import { execFileSync } from "node:child_process";
import { createSign, generateKeyPairSync } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { KINDS, photoFiles } from "../src/photos.js";

/** The checkout, for its code: the generator, the schema, styles and icons. Never for data/, products/ or product photos, which admin saves change. */
export const CODE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** All products as they were on 2026-12-28. Frozen: a test that read the live data would fail CI after an ordinary save. */
export const catalogue = () => JSON.parse(readFileSync(new URL("fixtures/catalogue.json", import.meta.url), "utf8"));
export const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
export const ORIGIN = "https://mobilecart.ph";

export const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export const seedReviews = () => ({
  summary: { source: "google", rating: 5, count: 253, as_of: "2026-12", read_url: "https://search.google.com/local/reviews?placeid=x", write_url: "https://search.google.com/local/writereview?placeid=x" },
  reviews: ["a", "b", "c"].map((k, i) => ({
    id: `google-${k}${k}${k}`, source: "google", author: `Person ${k.toUpperCase()}.`, rating: 5, recommends: null, date: `2025-0${i + 1}-01`,
    text: `Review ${k} <script>alert(1)</script>`, source_url: "https://www.google.com/maps/reviews/x", hidden: false, order: i + 1, pages: ["*"],
  })),
});

/** The start of a WebP file of this size: all that the generator and the admin ever read of one. */
export function webp(width, height) {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF\0\0\0\0WEBPVP8X", "latin1");
  bytes.writeUIntLE(width - 1, 24, 3);
  bytes.writeUIntLE(height - 1, 27, 3);
  return bytes;
}
/** Stands in for cwebp. */
export const fakeEncode = async (input, output, [width, height]) => writeFileSync(output, webp(width, height));

/** A hand-written page with everything check_site.py asks for. */
export const pageHtml = (title, body = "") => `<!doctype html>
<html><head><title>${title}</title><meta name="description" content="About ${title}"><link rel="canonical" href="${ORIGIN}/">
<script type="application/ld+json">
{"@graph": [
  {"@type": "ItemList", "name": "${title}"}
]}
</script></head><body><h1>${title}</h1>${body}</body></html>
`;

/**
 * The real generator, schema and site check with three products of the frozen catalogue, on hand-written
 * pages cut down to what those tools need. Built once per test file.
 */
function makeSeed() {
  const seed = mkdtempSync(path.join(os.tmpdir(), "mc-admin-seed-"));
  process.on("exit", () => rmSync(seed, { recursive: true, force: true }));
  const put = (file, content) => {
    mkdirSync(path.dirname(path.join(seed, file)), { recursive: true });
    writeFileSync(path.join(seed, file), content);
  };
  for (const part of ["tools/site-build", "data/schema", ".github/scripts/check_site.py", "assets/css", "assets/js", "assets/images/icons", "assets/images/brand", "assets/images/about",
    "assets/images/products/placeholder.svg", "assets/images/pdp/why-store.webp"]) {
    cpSync(path.join(CODE_ROOT, part), path.join(seed, part), { recursive: true });
  }

  const data = catalogue();
  data.products = data.products.filter((p) => ["iphone-18-pro", "iphone-17-pro", "ipad-mini-7"].includes(p.slug));
  data.extra_tiles = data.extra_tiles.filter((tile) => tile.name === "iPhone 16 Pro" && tile.listing === "products-iphone");
  put("data/products.json", `${JSON.stringify(data, null, 2)}\n`);
  put("data/reviews.json", `${JSON.stringify(seedReviews(), null, 2)}\n`);
  const photo = (kind, base) => photoFiles(kind, base).forEach((file, i) => put(file, webp(...(i ? KINDS[kind].small : KINDS[kind].large))));
  for (const item of [...data.products, ...data.extra_tiles]) {
    for (const base of JSON.stringify({ ...item, box: null, features: null }).matchAll(/"(?:hover_)?image":"([^"]+)"/g)) photo("product", base[1]);
    if (item.box?.image) photo("box", item.box.image);
  }

  const config = JSON.parse(readFileSync(path.join(seed, "tools/site-build/config.json"), "utf8"));
  for (const page of config.static_pages) put(`${page.path}index.html`, pageHtml(page.path || "Home", [
    page.path ? "" : '<a href="/products/iphone-18-pro/">iPhone 18 Pro</a>',
    ...config.review_pages.filter((name) => page.path === `${name}/`).map((name) => `\n<!-- site-build:reviews:${name} -->\n<!-- /site-build:reviews -->\n`),
  ].join("")));
  for (const page of config.listing_pages) {
    put(`${page.path}index.html`, pageHtml(page.path, page.listings.map((name) => `\n<!-- site-build:tiles:${name} -->\n<!-- /site-build:tiles -->\n`).join("")));
  }
  execFileSync(process.execPath, ["tools/site-build/build.mjs"], { cwd: seed });
  execFileSync("python3", [".github/scripts/check_site.py"], { cwd: seed }); // a failure here is about this fixture, not about a test
  return seed;
}
let builtSeed;

/** That site in a clone of a temporary bare repository. */
export function makeRepos(t) {
  builtSeed ??= makeSeed();
  const dir = mkdtempSync(path.join(os.tmpdir(), "mc-admin-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = path.join(dir, "origin.git");
  const seed = path.join(dir, "seed");
  const repo = path.join(dir, "repo");
  cpSync(builtSeed, seed, { recursive: true });
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(seed, file)), { recursive: true });
    writeFileSync(path.join(seed, file), text);
  };
  git(dir, "init", "--quiet", "--bare", "-b", "main", origin);
  git(seed, "init", "--quiet", "-b", "main");
  git(seed, "add", "--all");
  git(seed, "commit", "--quiet", "-m", "seed");
  git(seed, "push", "--quiet", origin, "main");
  git(dir, "clone", "--quiet", origin, repo);
  return {
    dir, origin, repo, seed,
    reviews: () => JSON.parse(git(origin, "show", "main:data/reviews.json")),
    products: () => JSON.parse(git(origin, "show", "main:data/products.json")).products,
    product: (slug) => JSON.parse(git(origin, "show", "main:data/products.json")).products.find((p) => p.slug === slug),
    page: (file) => git(origin, "show", `main:${file}`),
    files: () => git(origin, "ls-tree", "-r", "--name-only", "main").split("\n"),
    head: () => git(origin, "rev-parse", "main"),
    /** A commit pushed by someone else. */
    pushFromElsewhere(file, text) {
      git(seed, "pull", "--quiet", origin, "main");
      put(file, text);
      git(seed, "add", "--all");
      git(seed, "commit", "--quiet", "-m", `change ${file}`);
      git(seed, "push", "--quiet", origin, "main");
    },
  };
}

export async function startApp(t, { env = {}, fetch, now, encode = fakeEncode, limits } = {}) {
  const repos = makeRepos(t);
  const config = loadConfig({
    ADMIN_EMAILS: "Owner@Example.com", GOOGLE_CLIENT_ID: "client-1", GOOGLE_CLIENT_SECRET: "secret-1", SESSION_SECRET: "x".repeat(40),
    PUBLIC_ORIGIN: ORIGIN, REPO_DIR: repos.repo, DB_PATH: path.join(repos.dir, "a.sqlite"), ...env,
  });
  const db = openDb(config.dbPath);
  const logs = [];
  const app = createApp({ config, db, now, encode, limits, log: (line) => logs.push(line), fetch: fetch || (async () => { throw new Error("no network in tests"); }) });
  const server = http.createServer(app.handle);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { await app.publisher.idle(); server.closeAllConnections(); server.close(); db.close(); });

  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (url, options = {}) => globalThis.fetch(base + url, { redirect: "manual", ...options });
  /** A signed-in browser. */
  const signedIn = (email = "owner@example.com") => {
    const cookie = `__Secure-mc_session=${app.sessions.create(email)}`;
    const { csrf } = db.prepare("SELECT csrf FROM sessions ORDER BY rowid DESC LIMIT 1").get();
    return {
      cookie, csrf,
      get: (url) => request(url, { headers: { cookie } }),
      post: (url, pairs = [], headers = {}) => request(url, { method: "POST", headers: { cookie, origin: ORIGIN, ...headers }, body: new URLSearchParams([["_csrf", csrf], ...pairs]) }),
      /** Posts a save and waits for it to end. */
      async save(url, pairs) {
        const res = await this.post(url, pairs);
        const id = /^\/admin\/saves\/(\d+)$/.exec(res.headers.get("location") || "")?.[1];
        if (!id) throw new Error(`no save started: ${res.status} ${/role="alert">[\s\S]*?<\/div>/.exec(await res.text())?.[0]}`);
        await app.publisher.idle();
        return app.publisher.get(Number(id));
      },
    };
  };
  return { base, app, config, db, logs, repos, request, signedIn };
}

const unescape = (text) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[name]);

/** The fields a browser would send for the editor's form, as an editable list of pairs. */
export function formFields(markup) {
  const form = /<form class="editor"[\s\S]*?<\/form>/.exec(markup)[0].replace(/<template>[\s\S]*?<\/template>/g, "");
  const pairs = [];
  for (const [, tag, attributes, body] of form.matchAll(/<(input|textarea|select)\b((?:[^>"]|"[^"]*")*)>(?:([\s\S]*?)<\/\1>)?/g)) {
    const attr = (name) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];
    const name = attr("name");
    if (!name || (attr("type") === "checkbox" && !/\schecked\b/.test(attributes))) continue;
    const option = tag === "select" && (/<option value="([^"]*)" selected>/.exec(body) ?? /<option value="([^"]*)"/.exec(body))?.[1];
    if (tag === "select" && option === undefined) continue;
    pairs.push([name, unescape(tag === "input" ? attr("value") ?? "" : tag === "select" ? option : body.replace(/^\n/, "")).replace(/\r?\n/g, "\r\n")]);
  }
  return Object.assign(pairs, {
    /** Replaces the n-th field of this name. */
    set(name, value, n = 0) {
      const pair = pairs.filter(([key]) => key === name)[n];
      if (!pair) throw new Error(`no field ${name}`);
      pair[1] = value;
      return pairs;
    },
    get: (name) => pairs.find(([key]) => key === name)?.[1],
    drop(name, value) {
      const at = pairs.findIndex(([key, v]) => key === name && (value === undefined || v === value));
      if (at < 0) throw new Error(`no field ${name}`);
      pairs.splice(at, 1);
      return pairs;
    },
  });
}

/** Stands in for Google: signs id_tokens with its own key and records what it was sent. */
export function mockGoogle(claims = {}) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const calls = [];
  const state = { nonce: "", claims, forge: false, tokens: {}, routes: {} };
  const token = () => {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const body = `${part({ alg: "RS256", kid: "k1" })}.${part({ iss: "https://accounts.google.com", aud: "client-1", iat: now, exp: now + 3600, nonce: state.nonce, email: "owner@example.com", email_verified: true, sub: "1", ...state.claims })}`;
    return `${body}.${createSign("RSA-SHA256").update(body).sign(state.forge ? other.privateKey : privateKey).toString("base64url")}`;
  };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  return Object.assign(state, {
    calls,
    fetch: async (input, options = {}) => {
      const url = String(input);
      calls.push({ url, body: new URLSearchParams(options.body || ""), headers: options.headers || {} });
      for (const [prefix, answer] of Object.entries(state.routes)) if (url.startsWith(prefix)) return json(...[].concat(answer(new URL(url))));
      if (url.includes("/oauth2/v3/certs")) return json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" }] });
      if (url.includes("oauth2.googleapis.com/token")) return json({ id_token: token(), access_token: "at", ...state.tokens });
      throw new Error(`unexpected call to ${url}`);
    },
  });
}

export const read = (file) => readFileSync(file, "utf8");
