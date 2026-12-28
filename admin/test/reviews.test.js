import assert from "node:assert/strict";
import { test } from "node:test";
import { mapFacebookReview, mapGoogleReview, originalText } from "../src/importers.js";
import { mockGoogle, startApp } from "./helpers.js";

const versionOf = async (user) => /name="version" value="([^"]+)"/.exec(await (await user.get("/admin/reviews")).text())[1];
const link = (over = {}) => Object.entries({
  platform: "google", source_url: "https://maps.app.goo.gl/AbC123", author: "Ana R.", date: "2026-11-02", score: "5",
  text: "Fast and kind.\r\nWill be back!", pages: "*", genuine: "yes", ...over,
});

test("hides, reorders and pins reviews without touching their words", async (t) => {
  const { repos, signedIn } = await startApp(t);
  const user = signedIn();
  const before = repos.reviews().reviews;
  const job = await user.save("/admin/reviews/save", [
    ["version", await versionOf(user)],
    ["order", "google-ccc"], ["order", "google-aaa"], ["order", "google-bbb"],
    ["visible", "google-ccc"], ["visible", "google-bbb"],
    ["pages:google-ccc", "iphone-18-pro"], ["pages:google-ccc", "ipad-mini-7"], ["pages:google-aaa", "*"], ["pages:google-bbb", "*"],
    ["text:google-ccc", "hacked"], ["text", "hacked"],
  ]);
  assert.equal(job.status, "deploying", job.error);
  const after = repos.reviews().reviews;
  assert.deepEqual(after.map((r) => [r.id, r.order, r.hidden, r.pages]), [
    ["google-ccc", 1, false, ["iphone-18-pro", "ipad-mini-7"]], ["google-aaa", 2, true, ["*"]], ["google-bbb", 3, false, ["*"]],
  ]);
  for (const old of before) {
    const { text, author, rating, date, source_url } = after.find((r) => r.id === old.id);
    assert.deepEqual({ text, author, rating, date, source_url }, { text: old.text, author: old.author, rating: old.rating, date: old.date, source_url: old.source_url });
  }
});

test("a review can be shown on the About page only", async (t) => {
  const { repos, signedIn } = await startApp(t);
  const user = signedIn();
  assert.match(await (await user.get("/admin/reviews/add")).text(), /name="pages" value="about"> About page</);
  const order = ["google-aaa", "google-bbb", "google-ccc"];
  const job = await user.save("/admin/reviews/save", [["version", await versionOf(user)], ...order.flatMap((id) => [["order", id], ["visible", id]]),
    ["pages:google-aaa", "about"], ["pages:google-bbb", "*"], ["pages:google-ccc", "iphone-18-pro"]]);
  assert.equal(job.status, "deploying", job.error);
  assert.deepEqual(repos.reviews().reviews.map((r) => r.pages), [["about"], ["*"], ["iphone-18-pro"]]);
  const on = (file) => ["Review a", "Review b", "Review c"].map((words) => repos.page(file).includes(words));
  assert.deepEqual(on("about/index.html"), [true, true, false]);
  assert.deepEqual(on("products/iphone-18-pro/index.html"), [false, true, true]);
  assert.match(await (await user.get("/admin/reviews")).text(), /name="pages:google-aaa" value="about" checked> About page</);
});

test("refuses an incomplete list, an unknown page, or no page", async (t) => {
  const { repos, signedIn } = await startApp(t);
  const user = signedIn();
  const version = await versionOf(user);
  const head = repos.head();
  assert.equal((await user.save("/admin/reviews/save", [["version", version], ["order", "google-aaa"], ["pages:google-aaa", "*"]])).status, "failed");
  assert.equal((await user.post("/admin/reviews/save", [["version", version], ["order", "google-aaa"], ["pages:google-aaa", "../../etc"]])).status, 400);
  assert.equal((await user.post("/admin/reviews/save", [["version", version], ["order", "google-aaa"]])).status, 400);
  assert.equal(repos.head(), head);
});

test("adds a real review by link, once", async (t) => {
  const { repos, signedIn } = await startApp(t);
  const user = signedIn();
  assert.equal((await user.save("/admin/reviews/add", link())).status, "deploying");
  const [added] = repos.reviews().reviews;
  assert.deepEqual([added.source, added.platform, added.author, added.rating, added.text, added.source_url, added.order, added.hidden],
    ["link", "google", "Ana R.", 5, "Fast and kind.\nWill be back!", "https://maps.app.goo.gl/AbC123", 1, false]);
  const again = await user.save("/admin/reviews/add", link());
  assert.equal(again.status, "failed");
  assert.match(again.error, /already/);

  assert.equal((await user.save("/admin/reviews/add", link({ platform: "facebook", source_url: "https://www.facebook.com/ana/posts/1", score: "yes", text: "Recommended" }))).status, "deploying");
  assert.deepEqual([repos.reviews().reviews[0].platform, repos.reviews().reviews[0].rating, repos.reviews().reviews[0].recommends], ["facebook", null, true]);
});

test("refuses a review without a genuine source", async (t) => {
  const { signedIn, db } = await startApp(t);
  const user = signedIn();
  for (const over of [
    { source_url: "" }, { source_url: "https://example.com/review" }, { source_url: "javascript:alert(1)" }, { source_url: "http://www.google.com/maps/x" },
    { source_url: "https://www.google.com.evil.com/maps/x" }, { source_url: "https://www.google.com/" }, { source_url: "https://www.facebook.com/ana/posts/1" },
    { author: "" }, { text: " " }, { date: "2999-01-01" }, { date: "2026-02-31" }, { score: "" }, { score: "9" }, { score: "yes" }, { genuine: "" }, { pages: "nope" },
    { platform: "" }, { platform: "constructor" }, { platform: "__proto__" }, { platform: "toString" }, { platform: "facebook", source_url: "https://www.facebook.com/ana/posts/1", score: "constructor" },
  ]) {
    const res = await user.post("/admin/reviews/add", link(over));
    assert.equal(res.status, 400, JSON.stringify(over));
    assert.match(await res.text(), /role="alert"/);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM publishes").get().n, 0);

  // Everything at once: each problem links to its field, and what was typed is still there.
  const html = await (await user.post("/admin/reviews/add", [["author", "Ana R."], ["text", ""]])).text();
  const links = [...html.matchAll(/<li><a href="#f-([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(links, ["platform", "source_url", "date", "score", "text", "pages", "genuine"]);
  for (const id of links) assert.match(html, new RegExp(` id="f-${id}" aria-invalid="true" aria-describedby="e-${id}"[\\s\\S]*id="e-${id}"`));
  assert.match(html, /name="author" id="f-author" required value="Ana R\."/);
});

test("maps Google and Facebook reviews", () => {
  const google = { reviewId: "r1", reviewer: { displayName: "Maria Clara Santos" }, starRating: "FOUR", comment: "Ayos!\n\n(Translated by Google)\nGood!", createTime: "2026-12-01T03:00:00Z" };
  const mapped = mapGoogleReview(google, "https://g");
  assert.deepEqual([mapped.author, mapped.rating, mapped.text, mapped.date, mapped.recommends], ["Maria Clara S.", 4, "Ayos!", "2026-12-01", null]);
  assert.equal(mapGoogleReview({ ...google, starRating: 4 }, "").rating, 4);
  assert.equal(mapGoogleReview({ ...google, comment: undefined }, ""), null);
  assert.equal(mapGoogleReview({ ...google, starRating: "STAR_RATING_UNSPECIFIED" }, ""), null);
  assert.equal(originalText("(Translated by Google) Good!\n\n(Original)\nAyos!"), "Ayos!");

  const facebook = { created_time: "2026-10-01T03:00:00+0000", recommendation_type: "negative", review_text: "Slow" };
  const fb = mapFacebookReview(facebook, "https://f");
  assert.deepEqual([fb.author, fb.rating, fb.recommends, fb.date], ["Facebook user", null, false, "2026-10-01"]);
  assert.equal(mapFacebookReview({ ...facebook, review_text: "" }, ""), null);
});

test("Google import: connect, queue, approve, and never bring back a rejected review", async (t) => {
  const google = mockGoogle();
  google.tokens = { refresh_token: "rt-secret", scope: "openid https://www.googleapis.com/auth/business.manage" };
  const { app, db, repos, signedIn, request, logs } = await startApp(t, { fetch: google.fetch, env: { GBP_ACCOUNT_ID: "accounts/11", GBP_LOCATION_ID: "22" } });
  const review = (n, comment) => ({ reviewId: `r${n}`, reviewer: { displayName: "Ben Cruz" }, starRating: "FIVE", comment, createTime: "2026-12-01T03:00:00Z" });
  google.routes["https://mybusiness.googleapis.com/v4/accounts/11/locations/22/reviews"] = (url) => (url.searchParams.get("pageToken")
    ? { reviews: [review(3, "Third"), review(4, undefined)] }
    : { reviews: [review(1, "Great shop"), review(2, "Second"), review(9, repos.reviews().reviews[0].text)], averageRating: 4.96, totalReviewCount: 260, nextPageToken: "n" });
  const user = signedIn();

  const start = await user.post("/admin/connect/google");
  const url = new URL(start.headers.get("location"));
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.match(url.searchParams.get("scope"), /business\.manage/);
  const flow = start.headers.getSetCookie()[0].split(";")[0];
  const back = `/admin/connect/google/callback?code=c&state=${url.searchParams.get("state")}`;
  const other = signedIn(); // someone else's session cannot finish it
  assert.equal((await request(back, { headers: { cookie: `${other.cookie}; ${flow}` } })).status, 403);
  assert.equal((await request(back, { headers: { cookie: `${user.cookie}; ${flow}` } })).status, 303);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM settings").all()).includes("rt-secret"), "refresh token is encrypted");

  const head = repos.head();
  assert.equal((await user.post("/admin/reviews/import/google")).status, 303);
  const page = await (await user.get("/admin/reviews/import")).text();
  assert.match(page, /3 new reviews to look at/);
  assert.match(page, /1 rating without words/);
  assert.equal(repos.head(), head, "an import publishes nothing");
  assert.ok(!google.calls.some((c) => c.url.includes("rt-secret") || c.url.includes("access_token")));

  const ids = [...page.matchAll(/name="id" value="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 3);
  await user.post("/admin/reviews/queue", [["id", ids[0]], ["decision", "reject"]]);
  assert.equal((await user.save("/admin/reviews/queue", [["id", ids[1]], ["decision", "approve"]])).status, "deploying");
  assert.equal(repos.reviews().reviews[0].id, ids[1]);
  assert.equal(repos.reviews().reviews[0].author, "Ben C.");

  await user.post("/admin/reviews/import/google");
  assert.match(await (await user.get("/admin/reviews/import")).text(), /0 new reviews/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM review_queue WHERE status = 'pending'").get().n, 1);

  assert.equal((await user.save("/admin/reviews/summary")).status, "deploying");
  assert.deepEqual([repos.reviews().summary.rating, repos.reviews().summary.count], [5, 260]);

  google.routes["https://mybusiness.googleapis.com/v4/"] = undefined;
  google.routes = { "https://mybusiness.googleapis.com/": () => [{ error: {} }, 429] };
  const denied = await user.post("/admin/reviews/import/google");
  assert.equal(denied.status, 502);
  assert.match(await denied.text(), /not approved/);
  assert.ok(!logs.join().includes("rt-secret"));
  await app.publisher.idle();
});

test("Facebook import explains when Meta has switched reviews off", async (t) => {
  const answers = [
    [{ data: [{ created_time: "2026-10-01T03:00:00+0000", recommendation_type: "positive", review_text: "Legit", reviewer: { name: "Joy Tan" } }], paging: { next: "https://graph.facebook.com/x?access_token=fb-secret", cursors: { after: "c1" } } }, 200],
    [{ data: [] }, 200],
    [{ error: { code: 12 } }, 400],
  ];
  const calls = [];
  const fetch = async (url, options) => { calls.push([String(url), options.headers.Authorization]); const [body, status] = answers.shift(); return new Response(JSON.stringify(body), { status }); };
  const { signedIn, logs } = await startApp(t, { fetch, env: { FB_PAGE_ID: "55", FB_PAGE_TOKEN: "fb-secret" } });
  const user = signedIn();
  assert.equal((await user.post("/admin/reviews/import/facebook")).status, 303);
  assert.match(await (await user.get("/admin/reviews/import")).text(), /Joy T\.[\s\S]*Recommends/);
  assert.match(await (await user.post("/admin/reviews/import/facebook")).text(), /switched off/);
  assert.ok(calls.every(([url, auth]) => url.startsWith("https://graph.facebook.com/v21.0/55/ratings?") && !url.includes("fb-secret") && auth === "Bearer fb-secret"));
  assert.ok(!logs.join().includes("fb-secret"));
});
