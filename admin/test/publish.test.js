import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPublisher } from "../src/publish.js";
import { addReviews } from "../src/reviews.js";
import { git, HAS_ASTRO, linkModules, pageHtml, startApp, STUB_COMMANDS } from "./helpers.js";

const review = (n) => ({ id: `link-${n}${n}${n}`, source: "link", author: `Ana ${n}`, rating: 5, recommends: null, date: "2026-01-01", text: `Text ${n}`, source_url: "https://g.co/x", hidden: false, order: 0, pages: ["*"] });
const job = (n, extra = {}) => ({ what: `Add ${n}`, email: "owner@example.com", change: (repo) => { addReviews(repo, [review(n)]); }, ...extra });
const finish = async (app, id) => { await app.publisher.idle(); return app.publisher.get(id); };
const clean = (repo) => git(repo, "status", "--porcelain") === "" && git(repo, "rev-parse", "HEAD") === git(repo, "rev-parse", "origin/main");

const CONTACT = "src/pages/contact/index.html";
const contact = (words) => pageHtml("contact/", words);

test("a save pulls first, makes one commit on main, and leaves the clone clean", async (t) => {
  const { app, repos } = await startApp(t);
  repos.pushFromElsewhere(CONTACT, contact("new"));
  let done = 0;
  const result = await finish(app, app.publisher.start(job(1, { done: () => { done += 1; } })));
  assert.equal(result.status, "deploying", result.error);
  assert.equal(result.sha, repos.head());
  assert.equal(git(repos.origin, "log", "-1", "--format=%s", "main"), "Admin: Add 1");
  assert.equal(git(repos.origin, "log", "-1", "--format=%an %ae %cn %ce", "main"), "MobileCart Admin admin@mobilecart.ph MobileCart Admin admin@mobilecart.ph");
  assert.doesNotMatch(git(repos.origin, "log", "--format=%B%an%ae%cn%ce", "main"), /owner@example/, "the repository is public");
  assert.equal(result.email, "owner@example.com");
  assert.equal(repos.file(CONTACT), contact("new").trim());
  assert.equal(git(repos.origin, "show", "--name-only", "--format=", "main"), "data/reviews.json", "the built pages are not committed");
  assert.match(repos.page("contact/index.html"), /new/);
  assert.match(repos.page("products/ipad-mini-7/index.html"), /Text 1/);
  assert.equal(done, 1);
  assert.ok(clean(repos.repo));
});

test("saves started together run one after the other", async (t) => {
  const { app, repos } = await startApp(t);
  const ids = [1, 2, 3].map((n) => app.publisher.start(job(n)));
  await app.publisher.idle();
  assert.deepEqual(ids.map((id) => app.publisher.get(id).status), ["deploying", "deploying", "deploying"]);
  assert.equal(repos.reviews().reviews.length, 6);
  assert.equal(git(repos.origin, "rev-list", "--count", "main"), "4");
});

test("a failed site check publishes nothing and is explained", async (t) => {
  const { app, repos } = await startApp(t);
  const head = repos.head();
  let done = 0;
  const result = await finish(app, app.publisher.start(job(1, {
    change: (repo) => writeFileSync(path.join(repo, "src/pages/new.html"), pageHtml("new.html", '<a href="/gone/">x</a>')), done: () => { done += 1; },
  })));
  assert.equal(result.status, "failed");
  assert.match(result.error, /new\.html: broken link \/gone\//);
  assert.equal(repos.head(), head);
  assert.equal(done, 0);
  assert.ok(clean(repos.repo));
  assert.ok(!existsSync(path.join(repos.repo, "src/pages/new.html")));
});

test("a rejected push resets to origin/main and the next save works", async (t) => {
  const { app, repos } = await startApp(t);
  const lost = await finish(app, app.publisher.start(job(1, {
    change: (repo) => { addReviews(repo, [review(1)]); repos.pushFromElsewhere(CONTACT, contact("race")); },
  })));
  assert.equal(lost.status, "failed");
  assert.match(lost.error, /someone else/);
  assert.ok(clean(repos.repo));
  const next = await finish(app, app.publisher.start(job(2)));
  assert.equal(next.status, "deploying");
  assert.deepEqual(repos.reviews().reviews.map((r) => r.id).slice(0, 2), ["link-222", "google-aaa"]);
});

test("leftovers of a save that was cut off are cleared, not published", async (t) => {
  const { app, repos } = await startApp(t);
  writeFileSync(path.join(repos.repo, CONTACT), "<html>half written</html>");
  git(repos.repo, "commit", "--quiet", "-am", "never pushed");
  writeFileSync(path.join(repos.repo, "junk.txt"), "x");
  assert.equal((await finish(app, app.publisher.start(job(1)))).status, "deploying");
  assert.doesNotMatch(git(repos.origin, "log", "--format=%s", "main"), /never pushed/);
  assert.ok(!existsSync(path.join(repos.repo, "junk.txt")));
});

test("in development, local changes are never discarded", async (t) => {
  const { app, repos } = await startApp(t, { env: { NODE_ENV: "development" } });
  writeFileSync(path.join(repos.repo, CONTACT), "<html>my work</html>");
  const result = await finish(app, app.publisher.start(job(1)));
  assert.equal(result.status, "failed");
  assert.match(git(repos.repo, "status", "--porcelain"), /contact\/index\.html/);
});

test("a page opened before someone else's change cannot overwrite it", async (t) => {
  const { app, repos, signedIn } = await startApp(t);
  const user = signedIn();
  const version = /name="version" value="([^"]+)"/.exec(await (await user.get("/admin/reviews")).text())[1];
  await finish(app, app.publisher.start(job(1)));
  const order = ["google-aaa", "google-bbb", "google-ccc"];
  const result = await user.save("/admin/reviews/save", [["version", version], ...order.map((id) => ["order", id]), ...order.map((id) => [`pages:${id}`, "*"])]);
  assert.equal(result.status, "failed");
  assert.match(result.error, /changed after you opened/);
  assert.equal(repos.reviews().reviews.length, 4);
});

test("saving without a change makes no commit", async (t) => {
  const { app, repos } = await startApp(t);
  const head = repos.head();
  assert.equal((await finish(app, app.publisher.start(job(1, { change: () => {} })))).status, "unchanged");
  assert.equal(repos.head(), head);
});

/** Shell commands to run after the stub build, in the clone. */
const buildAnd = (script) => ({ ...STUB_COMMANDS, build: ["sh", "-c", `"$0" "$1" && ${script}`, ...STUB_COMMANDS.build] });

test("installing and building run without our secrets", async (t) => {
  process.env.SESSION_SECRET_PROBE = "leak";
  t.after(() => delete process.env.SESSION_SECRET_PROBE);
  const { app, repos } = await startApp(t, { commands: { ...buildAnd("env > dist/env"), install: ["sh", "-c", "mkdir -p node_modules && env > node_modules/env"] } });
  assert.equal((await finish(app, app.publisher.start(job(1)))).status, "deploying");
  for (const file of ["dist/env", "node_modules/env"]) {
    const env = readFileSync(path.join(repos.repo, file), "utf8");
    assert.match(env, /^PATH=/m);
    assert.doesNotMatch(env, /leak|SESSION|SECRET|DB_PATH/);
  }
});

test("a save can only change the data and product photos", async (t) => {
  const { app, repos } = await startApp(t, { commands: buildAnd('file=$(cat ../extra-file) && mkdir -p "$(dirname "$file")" && echo >> "$file"') });
  const head = repos.head();
  for (const file of ["tools/evil.mjs", "admin/src/evil.js", "package.json", "src/pages/evil.astro", "data/schema/product.schema.json", "public/assets/js/main.js", "public/assets/images/products/evil.svg", "evil"]) {
    writeFileSync(path.join(repos.dir, "extra-file"), file);
    assert.match((await finish(app, app.publisher.start(job(1)))).error, /outside the site's content/, file);
    assert.equal(repos.head(), head);
    assert.ok(clean(repos.repo));
  }
});

test("the build's tools are installed once, and again when package-lock.json changes", async (t) => {
  const log = path.join(mkdtempSync(path.join(os.tmpdir(), "mc-install-")), "log");
  t.after(() => rmSync(path.dirname(log), { recursive: true }));
  const installs = () => readFileSync(log, "utf8").trim().split("\n");
  writeFileSync(`${log}.exit`, "0");
  const { app, repos } = await startApp(t, { commands: { ...STUB_COMMANDS, install: ["sh", "-c", `rm -rf node_modules; mkdir node_modules; cksum < package-lock.json >> "${log}"; echo no network >&2; exit $(cat "${log}.exit")`] } });
  const save = async (n) => finish(app, app.publisher.start(job(n)));
  assert.equal((await finish(app, app.publisher.start(job(9, { change: () => {} })))).status, "unchanged");
  assert.ok(!existsSync(log), "not for a save without a change");
  for (const n of [1, 2]) assert.equal((await save(n)).status, "deploying");
  assert.equal(installs().length, 1);

  writeFileSync(`${log}.exit`, "1");
  repos.pushFromElsewhere("package-lock.json", "{}");
  const head = repos.head();
  const failed = await save(3);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /could not be installed[\s\S]*no network/);
  assert.equal(repos.head(), head);
  assert.ok(clean(repos.repo));

  writeFileSync(`${log}.exit`, "0");
  for (const n of [4, 5]) assert.equal((await save(n)).status, "deploying");
  assert.equal(installs().length, 3, "tried again after the failure, then left alone");
  assert.notEqual(installs()[2], installs()[0]);

  rmSync(path.join(repos.repo, "node_modules"), { recursive: true });
  assert.equal((await save(6)).status, "deploying");
  assert.equal(installs().length, 4, "and when node_modules is gone");
});

const badIcon = (repo) => {
  const file = path.join(repo, "data/products.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  data.products[0].features[0].icon = "rocket";
  writeFileSync(file, JSON.stringify(data));
};

test("what the build refuses is shown in its own words", async (t) => {
  const { app, repos } = await startApp(t);
  const head = repos.head();
  const result = await finish(app, app.publisher.start(job(1, { change: badIcon })));
  assert.deepEqual([result.status, /^products\/[a-z0-9-]+\/: missing icon rocket$/.test(result.error)], ["failed", true], result.error);
  assert.equal(repos.head(), head);
  assert.ok(clean(repos.repo));
});

test("a build that breaks shows the error without its stack trace", async (t) => {
  const { app, repos } = await startApp(t, { commands: buildAnd('printf "TypeError: no\\n  Stack trace:\\n    at x" >&2; exit 1') });
  const head = repos.head();
  const result = await finish(app, app.publisher.start(job(1)));
  assert.deepEqual([result.status, result.error], ["failed", "TypeError: no"]);
  assert.equal(repos.head(), head);
});

test("a build error leaves out npm's lines, times and the server's folders, and names the post", async (t) => {
  const fail = (lines) => buildAnd(`printf '%s\\n' "npm notice run build" "13:38:25 [content] Syncing content" ${lines.map((line) => `"${line}"`).join(" ")} >&2; exit 1`);
  for (const [lines, expected] of [
    [["p-1.md: Invalid URL", "  Location:", "    $PWD/src/content.config.ts:265:13", "  Stack trace:", "    at x"], "The post at blog/p-1/ was refused: Invalid URL"],
    [["$PWD/content/posts/p-1.md: Raw HTML is not allowed", "  Location:", "    $PWD/x.ts:1:1"], "The post at blog/p-1/ was refused: Raw HTML is not allowed"],
    [["Cannot read $PWD/src/x.astro", "  Location:", "    $PWD/x.ts:1:1"], "Cannot read src/x.astro"],
  ]) {
    const { app } = await startApp(t, { commands: fail(lines) });
    assert.equal((await finish(app, app.publisher.start(job(1)))).error, expected);
  }
});

test("the real npm run build", { skip: !HAS_ASTRO && !process.env.CI && "run npm ci in the main folder first" }, async (t) => {
  const { app, repos, signedIn } = await startApp(t, { commands: { install: STUB_COMMANDS.install } });
  linkModules(repos.repo);

  const saved = await finish(app, app.publisher.start(job(1)));
  assert.equal(saved.status, "deploying", saved.error);
  assert.equal(git(repos.origin, "show", "--name-only", "--format=", "main"), "data/reviews.json");
  assert.match(repos.page("products/ipad-mini-7/index.html"), /Text 1/);

  const deleted = await signedIn().save("/admin/products/ipad-mini-7/delete", [["sure", "yes"]]);
  assert.equal(deleted.status, "deploying", deleted.error);
  assert.deepEqual(readdirSync(path.join(repos.repo, "dist/products")).sort(), ["accessories", "index.html", "ipad", "iphone", "iphone-17-pro", "iphone-18-pro", "mac"]);

  const head = repos.head();
  const refused = await finish(app, app.publisher.start(job(2, { change: badIcon })));
  assert.deepEqual([refused.status, /^products\/[a-z0-9-]+\/: missing icon rocket$/.test(refused.error)], ["failed", true], refused.error);
  assert.equal(repos.head(), head);
});

test("a save turns live when the site reports its commit, or a later one", async (t) => {
  let live = "unknown";
  let clock = Date.now();
  const { app, repos, signedIn } = await startApp(t, { now: () => clock, fetch: async (url) => { assert.match(String(url), /^https:\/\/mobilecart\.ph\/deploy\/version/); return new Response(`${live}\n`); } });
  const id = app.publisher.start(job(1));
  await app.publisher.idle();
  const user = signedIn();
  const state = async () => { clock += 5000; return (await user.get(`/admin/saves/${id}.json`)).json(); };
  assert.deepEqual([(await state()).status, (await state()).finished], ["deploying", false]);
  repos.pushFromElsewhere(CONTACT, contact("later"));
  live = repos.head();
  assert.deepEqual([(await state()).status, (await state()).finished], ["live", true]);
  assert.match(await (await user.get(`/admin/saves/${id}`)).text(), /On the site/);
});

/** Puts a git in front of the real one that can lose its connection. Set `mode` to choose how. */
function flakyGit(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mc-git-"));
  const PATH = process.env.PATH;
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(dir, "git"), `#!/bin/sh
mode=$(cat "${dir}/mode")
case " $* " in
  *" push "*) [ "$mode" = refused ] || [ "$mode" = "" ] || "${real}" "$@"
    [ "$mode" = "" ] || { echo "Connection reset by peer" >&2; exit 128; } ;;
  *" fetch "*) case "$mode" in offline*) echo "Could not resolve host" >&2; exit 128 ;; esac ;;
esac
exec "${real}" "$@"
`);
  chmodSync(path.join(dir, "git"), 0o755);
  const set = (mode) => writeFileSync(path.join(dir, "mode"), mode);
  set("");
  process.env.PATH = `${dir}${path.delimiter}${PATH}`;
  t.after(() => { process.env.PATH = PATH; rmSync(dir, { recursive: true, force: true }); });
  return set;
}

test("a push that reports an error but arrived counts as saved", async (t) => {
  const git = flakyGit(t);
  const { app, repos } = await startApp(t);
  git("answer-lost");
  let done = 0;
  const result = await finish(app, app.publisher.start(job(1, { done: () => { done += 1; } })));
  assert.deepEqual([result.status, result.error, result.sha, done], ["deploying", null, repos.head(), 1]);
  assert.equal(repos.reviews().reviews.length, 4);
  git("refused");
  const lost = await finish(app, app.publisher.start(job(2, { done: () => { done += 1; } })));
  assert.deepEqual([lost.status, lost.sha, done], ["failed", null, 1]);
  assert.match(lost.error, /Connection reset/);
  assert.ok(clean(repos.repo));
});

test("without any answer it says so, and finds out later", async (t) => {
  const git = flakyGit(t);
  let clock = Date.now();
  const { app, repos, signedIn } = await startApp(t, { now: () => clock, fetch: async () => new Response("unknown") });
  const user = signedIn();
  let done = 0;
  // The connection breaks during the push, and stays down.
  const id = app.publisher.start(job(1, { change: (repo) => { addReviews(repo, [review(1)]); git("offline"); }, done: () => { done += 1; } }));
  assert.equal((await finish(app, id)).status, "unsure");
  assert.equal(done, 0);
  const page = await (await user.get(`/admin/saves/${id}`)).text();
  assert.match(page, /Checking whether the change arrived/);
  assert.doesNotMatch(page, /Not saved/);
  const ask = async () => { clock += 5000; await user.get(`/admin/saves/${id}.json`); await app.publisher.idle(); return app.publisher.get(id).status; };
  assert.equal(await ask(), "unsure");
  git("");
  assert.equal(await ask(), "deploying");
  assert.equal(done, 1);
  assert.equal(repos.head(), app.publisher.get(id).sha);
  assert.ok(clean(repos.repo) || (await app.publisher.sync(), clean(repos.repo)));
});

test("a save cut off by a restart while sending is looked up, not called failed", async (t) => {
  const { app, config, db, repos } = await startApp(t);
  const insert = db.prepare("INSERT INTO publishes (what, email, status, step, sha, created_at) VALUES ('x', 'a@b.c', 'running', 'Sending', ?, 0)");
  const arrived = Number(insert.run(repos.head()).lastInsertRowid);
  const lost = Number(insert.run("0".repeat(40)).lastInsertRowid);
  const restarted = createPublisher({ config, db, site: app.site });
  assert.deepEqual([arrived, lost].map((id) => restarted.get(id).status), ["unsure", "unsure"]);
  await restarted.sync();
  assert.deepEqual([arrived, lost].map((id) => restarted.get(id).status), ["deploying", "failed"]);
});
