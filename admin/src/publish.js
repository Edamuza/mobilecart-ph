import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HttpError } from "./http.js";

const BRANCH = "main";
const REMOTE_REF = `refs/remotes/origin/${BRANCH}`;
// All that a save may change. The pages are built from it in dist/, which git ignores.
const CONTENT = /^(data\/(products|reviews)\.json|content\/posts\/[a-z0-9-]+\.md|public\/assets\/images\/((products|pdp\/box)\/[^/]+|blog\/([^/]+\/)+[^/]+)\.webp)$/;
// Run in the clone, to see that the site still builds. The public site itself is built elsewhere, from main.
const COMMANDS = { install: ["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], build: ["npm", "run", "build"] };
const AUTHOR = ["-c", "user.name=MobileCart Admin", "-c", "user.email=admin@mobilecart.ph"];
const LIVE_CHECK_MS = 4000;

/**
 * Publishing: one save at a time becomes one commit on main.
 * After any failure the clone goes back to origin/main, so a bad save leaves nothing behind.
 * commands: { install, build } to use instead of npm, each a program and its arguments. For tests.
 */
export function createPublisher({ config, db, site, commands, fetch = globalThis.fetch, now = Date.now, log = console.error }) {
  const { install = COMMANDS.install, build = COMMANDS.build } = commands ?? {};
  const repo = config.repoDir;
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  // Only what git, npm and python need: no secret from our own environment is passed on.
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME || path.dirname(config.dbPath),
    LANG: "C.UTF-8",
    GIT_TERMINAL_PROMPT: "0",
    PYTHONDONTWRITEBYTECODE: "1",
    NO_COLOR: "1",
    ASTRO_TELEMETRY_DISABLED: "1",
    npm_config_update_notifier: "false",
  };
  if (config.sshKeyPath) {
    const knownHosts = path.join(path.dirname(config.dbPath), "known_hosts");
    env.GIT_SSH_COMMAND = `ssh -i ${quote(config.sshKeyPath)} -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=${quote(knownHosts)}`;
  }

  const tail = (text) => text.trim().slice(-1500);
  const run = (command, args, timeout = 90_000) => new Promise((resolve, reject) => {
    execFile(command, args, { cwd: repo, env, timeout, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout.trim());
      const output = `${stdout}\n${stderr}`.replace(/\/\/[^/@\s]+@/g, "//");
      reject(Object.assign(new Error(error.killed ? "It took too long and was stopped." : tail(output) || error.message), { killed: error.killed, output }));
    });
  });
  // Hooks are off: nothing in the clone gets to run just because git did.
  const git = (...args) => run("git", ["-c", "core.hooksPath=/dev/null", ...args]);
  const succeeds = (...args) => git(...args).then(() => true, () => false);

  const update = (id, fields) => {
    const keys = Object.keys(fields);
    db.prepare(`UPDATE publishes SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...Object.values(fields), id);
  };
  const row = (id) => db.prepare("SELECT * FROM publishes WHERE id = ?").get(id);

  // Whatever was running when the app stopped did not finish. A save that was being sent may have arrived.
  db.prepare("UPDATE publishes SET status = 'unsure', step = NULL, error = NULL WHERE status = 'running' AND sha IS NOT NULL").run();
  db.prepare("UPDATE publishes SET status = 'failed', step = NULL, error = ? WHERE status IN ('queued', 'running')")
    .run("The admin restarted during this save. Try again.");

  let queue = Promise.resolve();
  const exclusive = (task) => {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  };

  async function reset() {
    await git("reset", "--quiet", "--hard", REMOTE_REF);
    await git("clean", "-fdq");
  }

  const fetchMain = () => git("fetch", "--quiet", "origin", `+refs/heads/${BRANCH}:${REMOTE_REF}`);
  const landed = (sha) => succeeds("merge-base", "--is-ancestor", sha, REMOTE_REF);

  /** The commit is on main now, so a problem in here must not turn the save into a failed one. */
  const finish = (id, done) => {
    try { done?.(); } catch (error) { log(`publish ${id}: saved, but the admin's own records are behind: ${error.message}`); }
  };
  const afterPush = new Map(); // what is left to do for saves whose push may still turn out to have worked
  /** Once main could be read again: finds out about saves whose push gave no clear answer. */
  async function settle() {
    for (const { id, sha } of db.prepare("SELECT id, sha FROM publishes WHERE status = 'unsure'").all()) {
      if (await landed(sha)) {
        update(id, { status: "deploying", error: null });
        finish(id, afterPush.get(id));
      } else update(id, { status: "failed", sha: null, error: "The change did not reach GitHub. Try again." });
      afterPush.delete(id);
    }
  }

  /** Brings the clone to the latest main, clearing leftovers of a save that was cut off. */
  async function pull() {
    await fetchMain();
    await settle();
    const dirty = await git("status", "--porcelain");
    if (dirty || !(await succeeds("merge-base", "--is-ancestor", "HEAD", REMOTE_REF))) {
      if (config.development) throw new Error("This clone has local changes. In development they are never discarded: use a separate clone.");
      await reset();
    }
    await git("merge", "--quiet", "--ff-only", REMOTE_REF);
    site.refresh();
  }

  /** Installs what the build needs, when package-lock.json is not the one that was installed last. */
  async function installTools(step) {
    // npm empties node_modules first, so the note is gone unless the install finished.
    const note = path.join(repo, "node_modules/.installed-lock");
    const lock = createHash("sha256").update(readFileSync(path.join(repo, "package-lock.json"))).digest("hex");
    try { if (readFileSync(note, "utf8") === lock) return; } catch { /* nothing installed yet */ }
    step("Updating the site's tools");
    rmSync(note, { force: true });
    const [command, ...args] = install;
    await run(command, args, 300_000).catch((error) => { throw new Error(`The tools that build the site could not be installed. Try again later.\n${error.message}`); });
    writeFileSync(note, lock);
  }

  /** What went wrong in a build, without npm's own lines, times, places in the code and folders of the server. */
  function buildError(output) {
    // Astro writes each problem in the data as "**where**: what", with nothing between the stars when it is about the whole file.
    const problems = [...output.matchAll(/^\s*\*\*(.*?)\*\*: (.+)$/gm)].map(([, where, what]) => (where ? `${where}: ${what}` : what));
    // Our own loader (src/content.config.ts) names the file of the post.
    const posts = [...output.matchAll(/^(?:\S*\/)?([a-z0-9-]+)\.md: (.+)$/gm)].map(([, slug, what]) => `The post at blog/${slug}/ was refused: ${what}`);
    if (problems.length || posts.length) return new HttpError(422, [...posts, ...problems].join("\n"));
    const text = output.split(/\n\s*(?:Location|Stack trace):/)[0].replaceAll(`${realpathSync(repo)}/`, "").replaceAll(`${repo}/`, "").split("\n").filter((line) => !/^(?:npm |\d\d:\d\d:\d\d )/.test(line)).join("\n");
    return text.trim() ? new Error(tail(text)) : null;
  }

  /** Builds the site from the data into dist/. When the data is refused, only the list of problems is shown. */
  async function buildSite() {
    rmSync(path.join(repo, "dist"), { recursive: true, force: true });
    const [command, ...args] = build;
    await run(command, args, 300_000).catch((error) => {
      if (error.killed || !error.output) throw error;
      throw buildError(error.output) ?? error;
    });
  }

  async function work(id, { what, change, done, explain }) {
    const step = (name) => update(id, { status: "running", step: name });
    let touched = false;
    try {
      step("Getting the latest site");
      await pull();
      touched = true;
      step("Saving your changes");
      const afterBuild = await change(repo);
      if (!(await git("status", "--porcelain"))) {
        done?.();
        update(id, { status: "unchanged", step: null });
        return;
      }
      await installTools(step);
      step("Building the pages");
      await buildSite();
      afterBuild?.();
      step("Checking the site");
      await run("python3", [".github/scripts/check_site.py", "dist"]).catch((error) => {
        throw explain?.(error.message) ?? Object.assign(error, { message: error.message.replace(/^::error::/gm, "") });
      });
      await git("add", "--all");
      const files = (await git("diff", "--cached", "--no-renames", "--name-only", "-z")).split("\0").filter(Boolean);
      if (!files.every((file) => CONTENT.test(file))) throw new Error("The save tried to change files outside the site's content.");
      step("Sending to the site");
      // The repository is public: who did it stays in our own database (the Saves page).
      await git(...AUTHOR, "commit", "--quiet", "-m", `Admin: ${what.replace(/\s+/g, " ")}`);
      const sha = await git("rev-parse", "HEAD");
      update(id, { sha });
      try {
        await git("push", "--quiet", "origin", `HEAD:${BRANCH}`);
        await git("update-ref", REMOTE_REF, sha);
      } catch (error) {
        // The connection can break after GitHub took the commit, so main itself is asked.
        if (!(await fetchMain().then(() => true, () => false))) {
          log(`publish ${id}: push failed and main could not be read: ${error.message}`);
          if (done) afterPush.set(id, done);
          await reset();
          update(id, { status: "unsure", step: null });
          return;
        }
        if (!(await landed(sha))) {
          throw /non-fast-forward|fetch first|\[rejected\]/.test(error.message)
            ? new HttpError(409, "The site was updated by someone else at the same moment, so nothing was saved. Try again.")
            : error;
        }
        log(`publish ${id}: push reported an error, but the commit is on main: ${error.message}`);
      }
      update(id, { status: "deploying", step: null });
      finish(id, done);
    } catch (error) {
      if (touched) await reset().catch((e) => log(`publish ${id}: could not reset the clone: ${e.message}`));
      if (!(error instanceof HttpError)) log(`publish ${id} failed: ${error.message}`);
      update(id, { status: "failed", step: null, sha: null, error: error.message });
    } finally {
      site.refresh();
    }
  }

  let lastLiveCheck = 0;
  let settling = null;
  /** Moves a save from "deploying" to "live" once the public site reports it, or a newer commit that includes it. */
  async function checkLive(id) {
    const job = row(id);
    if (!["deploying", "unsure"].includes(job?.status) || now() - lastLiveCheck < LIVE_CHECK_MS) return;
    lastLiveCheck = now();
    try {
      if (job.status === "unsure") {
        // Not waited for: GitHub may be slow to fail, and the page asks again anyway.
        settling ??= exclusive(() => fetchMain().then(settle)).catch(() => {}).finally(() => { settling = null; });
        return;
      }
      const res = await fetch(`${config.origin}/deploy/version?t=${now()}`, { headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(8000) });
      const live = res.ok ? (await res.text()).trim() : "";
      if (!/^[0-9a-f]{40}$/.test(live)) return;
      if (live !== job.sha && !(await succeeds("cat-file", "-e", `${live}^{commit}`))) {
        await exclusive(fetchMain);
      }
      if (live === job.sha || await succeeds("merge-base", "--is-ancestor", job.sha, live)) {
        db.prepare("UPDATE publishes SET status = 'live' WHERE status = 'deploying' AND id <= ?").run(id);
      }
    } catch { /* the site may be busy deploying; the next check will tell */ }
  }

  return {
    /**
     * Queues a save and returns its id at once.
     * change(repoDir): edits files, and may return a function to run once the site is built in dist/.
     * done(): runs only after the push worked. explain(message): may turn a failed site check into a clearer error.
     * draft: what was submitted, kept so that a failed save can be reopened.
     */
    start({ what, email, change, done, explain, draft = null }) {
      const id = Number(db.prepare("INSERT INTO publishes (what, email, status, created_at, draft) VALUES (?, ?, 'queued', ?, ?)")
        .run(what, email, Math.floor(now() / 1000), draft && JSON.stringify(draft)).lastInsertRowid);
      exclusive(() => work(id, { what, change, done, explain }));
      return id;
    },
    get: row,
    recent: () => db.prepare("SELECT * FROM publishes ORDER BY id DESC LIMIT 30").all(),
    checkLive,
    /** Updates the clone without publishing, so pages show what is really on the site. */
    sync: () => exclusive(pull),
    idle: () => queue,
  };
}
