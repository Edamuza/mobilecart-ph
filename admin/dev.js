/* Runs the admin on this computer against a scratch copy of the site, with its
   own local "GitHub". Saves never reach the real repository. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.NODE_ENV !== "development") {
  console.error("dev.js only runs with NODE_ENV=development. Use: npm run dev");
  process.exit(1);
}

const root = fileURLToPath(new URL("..", import.meta.url));
const scratch = path.join(os.tmpdir(), "mobilecart-admin-dev");
const origin = path.join(scratch, "origin.git");
const repo = path.join(scratch, "repo");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

for (const dir of [origin, repo]) rmSync(dir, { recursive: true, force: true });
mkdirSync(scratch, { recursive: true });
const head = git("-C", root, "rev-parse", "HEAD");
git("clone", "--quiet", "--bare", root, origin);
git("-C", origin, "update-ref", "refs/heads/main", head);
git("-C", origin, "symbolic-ref", "HEAD", "refs/heads/main");
git("clone", "--quiet", "--branch", "main", origin, repo);
// Bring uncommitted work along, so the scratch site matches the files here.
for (const file of git("-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean)) {
  if (existsSync(path.join(root, file))) cpSync(path.join(root, file), path.join(repo, file));
  else rmSync(path.join(repo, file), { force: true });
}
if (git("-C", repo, "status", "--porcelain")) {
  git("-C", repo, "add", "--all");
  git("-C", repo, "-c", "user.name=Dev", "-c", "user.email=dev@localhost", "commit", "--quiet", "-m", "Uncommitted local work");
  git("-C", repo, "push", "--quiet", "origin", "main");
}

const port = process.env.PORT || "3100";
Object.assign(process.env, {
  ADMIN_EMAILS: process.env.ADMIN_EMAILS || "dev@localhost",
  SESSION_SECRET: process.env.SESSION_SECRET || randomBytes(48).toString("base64"),
  PUBLIC_ORIGIN: `http://localhost:${port}`,
  REPO_DIR: repo,
  DB_PATH: process.env.DB_PATH || path.join(scratch, "dev.sqlite"),
  PORT: port,
});
console.log(`Open http://localhost:${port}/admin/ (scratch copy in ${scratch})`);
await import("./src/server.js");
