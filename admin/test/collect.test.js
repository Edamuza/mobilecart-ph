import assert from "node:assert/strict";
import { test } from "node:test";
import { report } from "../src/analytics.js";
import { createLimiter, deviceOf, isBot, parseEvent, PER_IP_PER_MINUTE, senderOf, sourceOf } from "../src/collect.js";
import { KEEP_DAYS, tidyEvents } from "../src/retention.js";
import { decodeEntities } from "../../tools/site-build/lib/html.mjs";
import { catalogue, ORIGIN, PHONE, startApp } from "./helpers.js";

const poster = (request) => (data, headers = {}) => request("/api/collect", {
  method: "POST",
  headers: { "content-type": "application/json", "user-agent": PHONE, "x-real-ip": "203.0.113.7", origin: ORIGIN, ...headers },
  body: typeof data === "string" ? data : JSON.stringify(data),
});
const rows = (db) => db.prepare("SELECT * FROM events ORDER BY id").all();

test("stores each kind of event, and no address, browser or cookie", async (t) => {
  const { db, request } = await startApp(t, { now: () => Date.parse("2026-12-28T17:33:42Z") });
  const post = poster(request);
  const page = "/products/iphone-18-pro/";
  for (const event of [
    { t: "view", p: `${page}index.html?x=secret`, r: "l.instagram.com", us: "IG", um: "bio", uc: "xmas" },
    { t: "order", p: page, v: "instagram" },
    { t: "contact", p: "/contact/", v: "phone" },
    { t: "colour", p: page, v: "Glacier" },
    { t: "capacity", p: page, v: "256GB" },
  ]) {
    const res = await post(event, { cookie: "tracker=abc" });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("set-cookie"), null);
  }
  assert.equal((await post({ t: "view", p: "/" }, { "content-type": "text/plain;charset=UTF-8" })).status, 204);

  const [view, order, contact, colour, capacity, plain] = rows(db);
  assert.deepEqual({ ...view }, {
    id: 1, ts: Date.parse("2026-12-28T17:33:00Z") / 1000, day: "2026-12-29", type: "view", path: page, product: "iphone-18-pro", value: null,
    ref_host: "l.instagram.com", source: "instagram", utm_source: "ig", utm_medium: "bio", utm_campaign: "xmas", device: "mobile",
  });
  assert.deepEqual([order.product, order.value], ["iphone-18-pro", "instagram"]);
  assert.deepEqual([contact.product, contact.value], [null, "phone"]);
  assert.deepEqual([colour.value, capacity.value, plain.source], ["Glacier", "256GB", "direct"]);
  const dump = JSON.stringify(rows(db));
  for (const secret of ["203.0.113.7", "iPhone OS", "Mozilla", "tracker", "secret"]) assert.ok(!dump.includes(secret), secret);
});

test("drops what track.js would never send", async (t) => {
  const { db, request } = await startApp(t);
  const post = poster(request);
  for (const bad of ["not json", "[]", "null", "5", { t: "purchase", p: "/" }, { t: "view" }, { t: "view", p: "https://x/" }, { t: "view", p: 1 },
    { t: "order", p: "/", v: "carrier pigeon" }, { t: "contact", p: "/" }, { t: "colour", p: "/", v: "Black" },
    { t: "colour", p: "/products/iphone-18-pro/", v: "<img src=x>" }, { t: "colour", p: "/products/iphone-18-pro/", v: "<b>" }, { t: "capacity", p: "/products/iphone-18-pro/", v: "·" },
    { t: "colour", p: "/products/not-real/", v: "Black" }]) {
    assert.equal((await post(bad)).status, 204, JSON.stringify(bad));
  }
  assert.equal((await post({ t: "view", p: "/" }, { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" })).status, 204);
  assert.equal((await post({ t: "view", p: "/" }, { origin: "https://evil.example" })).status, 204);
  assert.equal(rows(db).length, 0);
  assert.equal((await post({ t: "view", p: "/", uc: "x".repeat(4000) })).status, 413);
  assert.equal((await request("/api/collect")).status, 405);
  assert.equal(rows(db).length, 0);
});

test("counts made-up pages together", async (t) => {
  const { db, request } = await startApp(t);
  const post = poster(request);
  await post({ t: "view", p: "/buy-pills/" });
  await post({ t: "view", p: "/../../etc/passwd", r: "bad host!" });
  assert.deepEqual(rows(db).map((r) => [r.path, r.ref_host]), [["(other)", null], ["(other)", null]]);
});

test("limits each address per minute, in memory, and ignores a forged X-Forwarded-For", async (t) => {
  let clock = 1_800_000_000_000;
  const { db, request } = await startApp(t, { now: () => clock });
  const post = poster(request);
  const send = (headers) => post({ t: "view", p: "/" }, headers);
  for (let i = 0; i < PER_IP_PER_MINUTE; i++) assert.equal((await send()).status, 204);
  assert.equal((await send()).status, 429);
  assert.equal((await send({ "x-real-ip": "203.0.113.8" })).status, 204);
  const forged = (i) => send({ "x-real-ip": "", "x-forwarded-for": `10.0.0.${i}, 198.51.100.1` });
  for (let i = 0; i < PER_IP_PER_MINUTE; i++) await forged(i);
  assert.equal((await forged(999)).status, 429);
  clock += 60_000;
  assert.equal((await send()).status, 204);
  assert.equal(rows(db).length, 2 * PER_IP_PER_MINUTE + 2);
});

test("recognises sources, devices and bots", () => {
  const source = (host, utm) => sourceOf(host, utm, "mobilecart.ph");
  for (const [host, utm, expected] of [
    ["www.google.com.ph", null, "google"], ["www.google.com", null, "google"], ["mail.google.com", null, "other"], ["notgoogle.com", null, "other"],
    ["gemini.google.com", null, "ai:gemini"], ["chatgpt.com", null, "ai:chatgpt"], [null, "chatgpt.com", "ai:chatgpt"], ["www.perplexity.ai", null, "ai:perplexity"],
    ["copilot.microsoft.com", null, "ai:copilot"], ["claude.ai", null, "ai:claude"], ["www.bing.com", null, "bing"], ["lm.facebook.com", null, "facebook"],
    ["l.instagram.com", null, "instagram"], ["www.tiktok.com", null, "tiktok"], [null, null, "direct"], [null, "newsletter", "other"],
    ["www.mobilecart.ph", null, "internal"], ["mobilecart.ph.evil.com", null, "other"],
  ]) assert.equal(source(host, utm), expected, `${host} ${utm}`);

  assert.equal(deviceOf(PHONE), "mobile");
  assert.equal(deviceOf("Mozilla/5.0 (Linux; Android 14; SM-X710) Safari/537.36"), "tablet");
  assert.equal(deviceOf("Mozilla/5.0 (Linux; Android 14; SM-S911B) Mobile Safari/537.36"), "mobile");
  assert.equal(deviceOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "desktop");
  for (const ua of ["", "curl/8.0", "GPTBot/1.0 (+https://openai.com/gptbot)", "facebookexternalhit/1.1 (+http://www.facebook.com)"]) assert.ok(isBot(ua), ua);
  assert.ok(!isBot(PHONE));
  assert.ok(!isBot("Mozilla/5.0 (Linux; Android 13; CUBOT P80) Mobile Safari/537.36"));
});

test("the report adds up, by Manila day, with the period before", async (t) => {
  let clock = Date.parse("2026-12-20T04:00:00Z");
  const { db, request, signedIn } = await startApp(t, { now: () => clock });
  const post = poster(request);
  await post({ t: "view", p: "/" }); // in the 7 days before
  clock = Date.parse("2026-12-14T04:00:00Z");
  await post({ t: "view", p: "/" }); // its very first day, so the two periods can be compared
  clock = Date.parse("2026-12-27T15:59:00Z"); // 23:59 on the 27th in Manila
  await post({ t: "view", p: "/products/iphone-18-pro/", r: "chatgpt.com" });
  clock = Date.parse("2026-12-27T16:01:00Z"); // 00:01 on the 28th
  await post({ t: "view", p: "/products/iphone-18-pro/", r: "mobilecart.ph" });
  await post({ t: "order", p: "/products/iphone-18-pro/", v: "instagram" });
  await post({ t: "colour", p: "/products/iphone-18-pro/", v: "Glacier" });

  const r = report(db, 7, clock);
  assert.deepEqual([r.from, r.to], ["2026-12-22", "2026-12-28"]);
  assert.deepEqual(r.totals, { view: 2, order: 1, contact: 0 });
  assert.equal(r.previous.view, 1);
  assert.equal(r.comparable, true);
  assert.deepEqual(r.daily.slice(-2).map((d) => [d.day, d.views, d.orders]), [["2026-12-27", 1, 0], ["2026-12-28", 1, 1]]);
  assert.deepEqual(r.sources.map((s) => ({ ...s })), [{ name: "ai:chatgpt", n: 1 }]);
  assert.deepEqual(r.picks, [{ product: "iphone-18-pro", total: 1, colour: [{ name: "Glacier", n: 1 }], capacity: [] }]);

  const body = await (await signedIn().get("/admin/?days=7")).text();
  assert.match(body, /ChatGPT/);
  assert.match(body, /iPhone 18 Pro/);
});

test("counts every colour and option the site has", () => {
  const { products } = catalogue();
  const site = { pages: new Set(products.map((p) => `/products/${p.slug}/`)), products: new Map(products.map((p) => [p.slug, p.name])) };
  let checked = 0;
  for (const p of products) {
    // The browser sends the text as shown, without tags and entities.
    const shown = (html) => html.replace(/<[^>]+>/g, "").replace(/&#?\w+;/g, decodeEntities).trim();
    for (const [type, options] of [["capacity", p.capacities.map(shown)], ["colour", p.colours.map((c) => c.name)]]) {
      for (const option of options) {
        const event = parseEvent(JSON.stringify({ t: type, p: `/products/${p.slug}/`, v: option }), { site, ownHost: "mobilecart.ph" });
        assert.deepEqual([event?.type, event?.product, event?.value], [type, p.slug, option], `${p.slug}: ${option}`);
        checked += 1;
      }
    }
  }
  assert.ok(checked > 190, String(checked));
  const seen = (v) => parseEvent(JSON.stringify({ t: "colour", p: `/products/${products[0].slug}/`, v }), { site, ownHost: "" })?.value;
  assert.equal(seen("(PRODUCT)RED"), "(PRODUCT)RED");
  const long = parseEvent(JSON.stringify({ t: "capacity", p: `/products/${products[0].slug}/`, v: "x".repeat(200) }), { site, ownHost: "" });
  assert.equal(long.value.length, 80, "a longer one is cut, not lost");
});

test("one IPv6 customer is one sender, however many addresses they use", async (t) => {
  assert.equal(senderOf("2001:db8:1:2::1"), senderOf("2001:0DB8:0001:0002:ffff:1:2:3"));
  assert.equal(senderOf("2001:db8::1"), senderOf("2001:db8:0:0:9::"));
  assert.notEqual(senderOf("2001:db8:1:2::1"), senderOf("2001:db8:1:3::1"));
  assert.equal(senderOf("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(senderOf("203.0.113.7"), "203.0.113.7");
  assert.equal(senderOf("fe80::1%en0"), "fe80:0:0:0");
  assert.equal(senderOf("unknown"), "unknown");

  const { request } = await startApp(t, { now: () => 1_800_000_000_000 });
  const send = (ip) => poster(request)({ t: "view", p: "/" }, { "x-real-ip": ip });
  for (let i = 1; i <= PER_IP_PER_MINUTE; i++) assert.equal((await send(`2001:db8:1:2::${i.toString(16)}`)).status, 204);
  assert.equal((await send("2001:db8:1:2:aaaa::1")).status, 429);
  assert.equal((await send("2001:db8:1:3::1")).status, 204);
});

test("addresses are forgotten when the minute ends, without another visitor", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 + 45_000 });
  const limiter = createLimiter();
  limiter.allowed("203.0.113.7");
  limiter.allowed("203.0.113.8");
  assert.equal(limiter.remembered, 2);
  t.mock.timers.tick(14_999);
  assert.equal(limiter.remembered, 2);
  t.mock.timers.tick(1);
  assert.equal(limiter.remembered, 0);
  limiter.allowed("203.0.113.7");
  t.mock.timers.tick(60_000);
  assert.equal(limiter.remembered, 0);
});

test("a flood stops at the day's limit, and the dashboard says so", async (t) => {
  let clock = Date.parse("2026-12-28T04:00:00Z");
  const { db, logs, request, signedIn } = await startApp(t, { now: () => clock, limits: { maxPerDay: 3 } });
  const post = poster(request);
  for (let i = 0; i < 6; i++) assert.equal((await post({ t: "view", p: "/" })).status, 204);
  assert.equal(rows(db).length, 3);
  assert.equal(logs.length, 1);
  assert.match(await (await signedIn().get("/admin/")).text(), /Counting stopped early on 28 Dec/);
  clock += 86_400_000;
  await post({ t: "view", p: "/" });
  assert.equal(rows(db).length, 4);
  assert.equal(report(db, 7, clock).incomplete, "2026-12-28");
  assert.equal(report(db, 7, clock + 30 * 86_400_000).incomplete, null);
});

test("old events are deleted after a while, and the oldest first when there are too many", async (t) => {
  const { app, db } = await startApp(t, { now: () => Date.parse("2026-12-28T04:00:00Z") });
  const add = db.prepare("INSERT INTO events (ts, day, type, path, device) VALUES (0, ?, 'view', '/', 'mobile')");
  const day = (ago) => new Date(Date.parse("2026-12-28T04:00:00Z") - ago * 86_400_000).toISOString().slice(0, 10);
  for (let ago = KEEP_DAYS + 25; ago >= 0; ago--) add.run(day(ago));
  assert.equal(await app.tidy(), 25);
  assert.equal(rows(db)[0].day, day(KEEP_DAYS));
  assert.equal(await app.tidy(), 0);

  const small = { maxEvents: 100, maxPerDay: 10, step: 7 };
  await tidyEvents(db, Date.parse("2026-12-28T04:00:00Z"), small);
  assert.equal(rows(db).length, 80, "room for two more days");
  assert.deepEqual([rows(db)[0].day, rows(db).at(-1).day], [day(79), day(0)]);
});
