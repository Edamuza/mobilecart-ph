import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { mockGoogle, ORIGIN, startApp } from "./helpers.js";

const cookieOf = (res, name) => res.headers.getSetCookie().find((c) => c.startsWith(`__Secure-${name}=`));

async function begin(request, google) {
  const res = await request("/admin/auth/google", { method: "POST", headers: { origin: ORIGIN } });
  assert.equal(res.status, 303);
  const url = new URL(res.headers.get("location"));
  google.nonce = url.searchParams.get("nonce");
  return { url, state: url.searchParams.get("state"), cookie: cookieOf(res, "mc_flow").split(";")[0] };
}
const callback = (request, { state, cookie }) => request(`/admin/auth/callback?code=c1&state=${state}`, { headers: { cookie } });

test("an allowed Google account signs in, with PKCE, state and nonce", async (t) => {
  const google = mockGoogle();
  const { request } = await startApp(t, { fetch: google.fetch });
  const flow = await begin(request, google);
  assert.equal(flow.url.origin + flow.url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(flow.url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(flow.url.searchParams.get("redirect_uri"), "https://mobilecart.ph/admin/auth/callback");

  const res = await callback(request, flow);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/admin/");
  const session = cookieOf(res, "mc_session");
  for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=43200", "Path=/admin"]) assert.ok(session.includes(part), part);
  assert.ok(google.calls.find((c) => c.url.includes("/token")).body.get("code_verifier").length >= 43);

  const home = await request("/admin/", { headers: { cookie: session.split(";")[0] } });
  assert.equal(home.status, 200);
  assert.match(await home.text(), /owner@example\.com/);
});

for (const [name, change] of [
  ["an account that is not on the list", { claims: { email: "stranger@example.com" } }],
  ["an unverified email", { claims: { email_verified: false } }],
  ["a token for another app", { claims: { aud: "someone-else" } }],
  ["a token from another issuer", { claims: { iss: "https://evil.example" } }],
  ["an expired token", { claims: { exp: 1 } }],
  ["a replayed nonce", { claims: { nonce: "old" } }],
  ["a token signed with another key", { forge: true }],
]) {
  test(`refuses ${name}`, async (t) => {
    const google = mockGoogle();
    const { request } = await startApp(t, { fetch: google.fetch });
    const flow = await begin(request, google);
    Object.assign(google, change);
    const res = await callback(request, flow);
    assert.equal(res.status, 403);
    assert.equal(cookieOf(res, "mc_session"), undefined);
  });
}

test("refuses a callback with the wrong state, no flow cookie, or an altered one, before calling Google", async (t) => {
  const google = mockGoogle();
  const { request } = await startApp(t, { fetch: google.fetch });
  const flow = await begin(request, google);
  assert.equal((await callback(request, { ...flow, state: "wrong" })).status, 403);
  assert.equal((await callback(request, { ...flow, cookie: "" })).status, 403);
  assert.equal((await callback(request, { ...flow, cookie: `${flow.cookie}x` })).status, 403);
  assert.equal(google.calls.length, 0);
});

test("sessions end after 12 hours, on sign out, and when altered", async (t) => {
  let clock = Date.now();
  const { request, signedIn } = await startApp(t, { now: () => clock });
  const user = signedIn();
  assert.equal((await user.get("/admin/")).status, 200);
  assert.equal((await request("/admin/", { headers: { cookie: `${user.cookie}x` } })).headers.get("location"), "/admin/login");
  clock += 12 * 3600_000 + 1000;
  assert.equal((await user.get("/admin/")).headers.get("location"), "/admin/login");

  const second = signedIn();
  assert.equal((await second.post("/admin/logout")).status, 303);
  assert.equal((await second.get("/admin/")).headers.get("location"), "/admin/login"); // the old cookie is dead, not just cleared
});

test("a session stops working when its email leaves the list", async (t) => {
  const { signedIn, config } = await startApp(t);
  const user = signedIn();
  config.adminEmails.delete("owner@example.com");
  assert.equal((await user.get("/admin/")).status, 303);
});

test("every POST needs the CSRF token and our own origin", async (t) => {
  const { request, signedIn, db } = await startApp(t);
  const user = signedIn();
  for (const url of ["/admin/logout", "/admin/reviews/save", "/admin/reviews/add", "/admin/reviews/queue", "/admin/reviews/import/google", "/admin/connect/google/disconnect"]) {
    assert.equal((await request(url, { method: "POST", headers: { cookie: user.cookie, origin: ORIGIN } })).status, 403, url);
  }
  assert.equal((await user.post("/admin/reviews/save", [], { origin: "https://evil.example" })).status, 403);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM publishes").get().n, 0);
  assert.equal((await request("/admin/reviews/save", { method: "POST" })).status, 401);
});

test("everything but sign-in and /api/collect is closed to visitors, and nothing leaks files", async (t) => {
  const { request, signedIn } = await startApp(t);
  for (const url of ["/admin/", "/admin/reviews", "/admin/products", "/admin/saves"]) assert.equal((await request(url)).headers.get("location"), "/admin/login", url);
  assert.equal((await request("/api/other")).status, 401);
  assert.equal((await request("/admin/saves/1.json")).status, 401);
  const user = signedIn();
  for (const url of ["/admin/assets/../src/app.js", "/admin/assets/%2e%2e/src/app.js", "/admin/assets/..%2f..%2fpackage.json", "/admin/src/config.js", "/admin/products/..%2f..%2fetc"]) {
    assert.equal((await user.get(url)).status, 404, url);
  }
});

test("admin pages carry the security headers and no inline script", async (t) => {
  const { request, signedIn } = await startApp(t);
  for (const res of [await request("/admin/login"), await signedIn().get("/admin/reviews")]) {
    const csp = res.headers.get("content-security-policy");
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /unsafe/);
    assert.match(res.headers.get("x-robots-tag"), /noindex/);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = await res.text();
    assert.doesNotMatch(body, /<script(?![^>]*\bsrc=)|\sstyle=|\son[a-z]+=/i);
    assert.doesNotMatch(body, /alert\(1\)<\/script>/); // the seeded review tries to inject one
  }
});

test("test sign-in exists only in development with ADMIN_DEV_LOGIN=1", async (t) => {
  const base = { ADMIN_EMAILS: "a@b.c", SESSION_SECRET: "x".repeat(40), PUBLIC_ORIGIN: ORIGIN, REPO_DIR: "/tmp/x", DB_PATH: "/tmp/x.sqlite", GOOGLE_CLIENT_ID: "i", GOOGLE_CLIENT_SECRET: "s" };
  assert.throws(() => loadConfig({ ...base, ADMIN_DEV_LOGIN: "1" }), /refusing to start/);
  assert.throws(() => loadConfig({ ...base, ADMIN_DEV_LOGIN: "1", NODE_ENV: "production" }), /refusing to start/);
  assert.equal(loadConfig({ ...base, NODE_ENV: "development" }).devLogin, false);
  assert.throws(() => loadConfig({ ...base, SESSION_SECRET: "short" }), /32/);
  assert.throws(() => loadConfig({ ...base, PUBLIC_ORIGIN: "http://mobilecart.ph" }), /https/);

  const dev1 = { ...base, NODE_ENV: "development", ADMIN_DEV_LOGIN: "1" };
  for (const origin of [ORIGIN, "http://mobilecart.ph", "https://localhost", "http://localhost.evil.com", "http://localhost@evil.com", "http://127.0.0.10", "http://10.0.0.5:3100"]) {
    assert.throws(() => loadConfig({ ...dev1, PUBLIC_ORIGIN: origin }), /only works when PUBLIC_ORIGIN/, origin);
  }
  for (const origin of ["http://localhost", "http://localhost:3100", "http://127.0.0.1:3100/"]) assert.equal(loadConfig({ ...dev1, PUBLIC_ORIGIN: origin }).devLogin, true, origin);
  assert.throws(() => loadConfig({ ...dev1, NODE_ENV: "production", PUBLIC_ORIGIN: "http://localhost:3100" }), /refusing to start/);

  const live = await startApp(t);
  assert.equal((await live.request("/admin/auth/dev", { method: "POST" })).status, 404);
  assert.doesNotMatch(await (await live.request("/admin/login")).text(), /Test sign-in/);
  const dev = await startApp(t, { env: { NODE_ENV: "development", ADMIN_DEV_LOGIN: "1", PUBLIC_ORIGIN: "http://localhost:3100" } });
  assert.equal((await dev.request("/admin/auth/dev", { method: "POST" })).headers.get("location"), "/admin/");
});
