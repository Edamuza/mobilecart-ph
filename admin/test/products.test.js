import assert from "node:assert/strict";
import { test } from "node:test";
import { productProblems, readProductForm } from "../src/product-form.js";
import { readIcons, readSchema } from "../src/products.js";
import { productPage } from "../src/views/products.js";
import { catalogue, CODE_ROOT, formFields, git, startApp, webp } from "./helpers.js";

const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

async function setUp(t, options) {
  const started = await startApp(t, options);
  const user = started.signedIn();
  return {
    ...started, user,
    open: async (path) => formFields(await (await user.get(path)).text()),
    async upload(kind) {
      const [width, height] = kind === "box" ? [1120, 1352] : [1360, 1360];
      const res = await started.request(`/admin/uploads?kind=${kind}`, { method: "POST", headers: { cookie: user.cookie, "x-csrf-token": user.csrf }, body: webp(width, height) });
      return (await res.json()).id;
    },
  };
}
const send = (fields) => fields.filter(([name]) => name !== "_csrf");
const problemsOf = async (res) => { assert.equal(res.status, 400); return /data-errors>[\s\S]*?<ul>([\s\S]*?)<\/ul>/.exec(await res.text())[1]; };

/** A filled-in form for a new phone with one colour photo. */
async function newPhone({ open, upload }) {
  const fields = await open("/admin/products/new?from=iphone-18-pro");
  fields.set("name", "Testphone 1");
  fields.set("slug", "testphone-1");
  fields.set("seo_title", "Testphone 1 | MobileCart PH");
  fields.set("seo_description", "A phone that only exists in a test.");
  fields.set("colour_upload", await upload("product"), 2); // Glacier, the default colour
  fields.set("box_upload", await upload("box"));
  fields.set("description", "Fast & <b>light</b>\r\nTwo lines, 5 < 6");
  return fields;
}

test("opening and saving any product changes nothing in it", () => {
  const data = catalogue();
  const schema = readSchema(CODE_ROOT);
  const shared = { version: "v", session: { csrf: "x" }, icons: readIcons(CODE_ROOT), faq: data.defaults.faq };
  assert.ok(data.products.length > 30);
  for (const product of data.products) {
    const listings = product.listings.map((entry) => entry.listing);
    const markup = String(productPage({ product, listings, isNew: false, ...shared }));
    const read = readProductForm(new URLSearchParams(formFields(markup)), product);
    assert.deepEqual(read, { product, uploads: {}, listings: read.listings }, product.slug);
    assert.deepEqual([...read.listings].sort(), [...listings].sort(), product.slug);
    assert.deepEqual(productProblems(read, { data, schema, isNew: false, photos: null }), [], product.slug);
  }
});

test("creates a product with photos, edits it, hides it, shows it and deletes it", async (t) => {
  const kit = await setUp(t);
  const { user, repos, open, upload } = kit;
  const before = repos.files();

  const created = await user.save("/admin/products/new", send(await newPhone(kit)));
  assert.equal(created.status, "deploying", created.error);
  const product = repos.product("testphone-1");
  assert.equal(product.lastmod, today());
  assert.equal(product.description, "Fast &amp; <b>light</b><br />Two lines, 5 &lt; 6");
  assert.deepEqual([product.default_colour, product.colours.map((c) => c.image), product.box.image], ["Glacier", [null, null, "testphone-1", null], "testphone-1"]);
  assert.deepEqual(product.listings.map((entry) => entry.listing), ["products-iphone", "iphone"]);
  const page = repos.page("products/testphone-1/index.html");
  assert.match(page, /Fast &amp; <b>light<\/b><br \/>Two lines, 5 &lt; 6/);
  assert.match(page, /assets\/images\/products\/testphone-1-680\.webp/);
  assert.match(repos.page("sitemap.xml"), /products\/testphone-1\//);
  const shelf = repos.page("products/iphone/index.html");
  assert.ok(shelf.indexOf("testphone-1/") > 0 && shelf.indexOf('href="/products/testphone-1/') < shelf.indexOf('href="/products/iphone-18-pro/'), "a new tile goes first");

  const fields = await open("/admin/products/testphone-1");
  fields.set("status", "pre_order");
  fields.set("capacities", "256GB\r\n1TB\r\n");
  fields.set("colour_name", "Ice", 2);
  fields.set("default_colour", "Ice");
  fields.set("colour_upload", await upload("product"), 0);
  fields.push(["spec_term", "New line"], ["spec_detail", "Added"], ["price", "1"]);
  const edited = await user.save("/admin/products/testphone-1", send(fields));
  assert.equal(edited.status, "deploying", edited.error);
  const after = repos.product("testphone-1");
  assert.deepEqual([after.status, after.capacities, after.default_colour, after.price], ["pre_order", ["256GB", "1TB"], "Ice", undefined]);
  assert.deepEqual(after.colours.map((c) => c.image), ["testphone-1-color-black", null, "testphone-1", null]);
  assert.deepEqual(after.specs.at(-1), { term: "New line", detail: "Added" });

  assert.equal((await user.save("/admin/products/testphone-1/hide")).status, "deploying");
  assert.deepEqual(repos.product("testphone-1").listings, []);
  assert.doesNotMatch(repos.page("products/iphone/index.html"), /testphone-1/);
  assert.match(repos.page("products/testphone-1/index.html"), /testphone-1/, "its own page stays");
  assert.match(await (await user.get("/admin/products/testphone-1")).text(), /Show it again/);
  assert.equal((await user.save("/admin/products/testphone-1/show")).status, "deploying");
  assert.deepEqual(repos.product("testphone-1").listings, after.listings);

  assert.equal((await user.post("/admin/products/testphone-1/delete")).status, 400, "needs the tick");
  const deleted = await user.save("/admin/products/testphone-1/delete", [["sure", "yes"]]);
  assert.equal(deleted.status, "deploying", deleted.error);
  assert.deepEqual(repos.files(), before, "its photos are gone, everything else is still there");
  assert.throws(() => repos.page("products/testphone-1/index.html"), /ENOENT/);
  assert.equal((await user.get("/admin/products/testphone-1")).status, 404);
});

test("a photo nothing shows any more is deleted, a shared one is kept", async (t) => {
  const { user, repos, open } = await setUp(t);
  const fields = await open("/admin/products/iphone-18-pro");
  // Silver is only a colour here; Burgundy is also the hover picture of the tiles.
  fields.set("colour_image", "", 1);
  fields.set("colour_image", "", 3);
  fields.drop("gallery_colour", "Silver");
  fields.drop("gallery_image"); fields.drop("gallery_upload"); fields.drop("gallery_alt");
  fields.drop("gallery_colour", "Burgundy");
  fields.drop("gallery_image"); fields.drop("gallery_upload"); fields.drop("gallery_alt");
  const job = await user.save("/admin/products/iphone-18-pro", send(fields));
  assert.equal(job.status, "deploying", job.error);
  const files = repos.files();
  assert.ok(!files.includes("public/assets/images/products/iphone-18-pro-3.webp") && !files.includes("public/assets/images/products/iphone-18-pro-3-680.webp"));
  assert.ok(files.includes("public/assets/images/products/iphone-18-pro-2.webp"));
});

test("refuses to delete a product that other tiles or the home page open", async (t) => {
  const { user, repos } = await setUp(t);
  const head = repos.head();
  const tile = await user.save("/admin/products/iphone-17-pro/delete", [["sure", "yes"]]);
  assert.match(tile.error, /Not deleted: .*"iPhone 16 Pro" \(Shop page, iPhone shelf\)/);
  assert.doesNotMatch(await (await user.get("/admin/products/iphone-17-pro")).text(), /iphone-17-pro\/delete/);
  const home = await user.save("/admin/products/iphone-18-pro/delete", [["sure", "yes"]]);
  assert.match(home.error, /^Not deleted: index\.html still links to this product/);
  assert.equal(repos.head(), head);
  assert.equal(git(repos.repo, "status", "--porcelain"), "");
});

test("deleting a product hides the reviews that were only on its page", async (t) => {
  const { app, user, repos } = await setUp(t);
  const data = repos.reviews();
  data.reviews[0].pages = ["ipad-mini-7"];
  data.reviews[1].pages = ["ipad-mini-7", "iphone-18-pro"];
  repos.pushFromElsewhere("data/reviews.json", JSON.stringify(data));
  await app.publisher.sync();
  const job = await user.save("/admin/products/ipad-mini-7/delete", [["sure", "yes"]]);
  assert.equal(job.status, "deploying", job.error);
  assert.deepEqual(repos.reviews().reviews.map((r) => [r.pages, r.hidden]), [[["*"], true], [["iphone-18-pro"], false], [["*"], false]]);
});

test("says what is wrong, keeps what was typed and starts no save", async (t) => {
  const kit = await setUp(t);
  const { user, open, db } = kit;
  const cases = [
    ["name", "", /Name: /], ["seo_title", "x".repeat(61), /61 characters, the limit is 60/], ["seo_description", "x".repeat(161), /161 characters, the limit is 160/],
    ["description", '<a href="https://evil.example">x</a>', /Description: /], ["description", "<script>alert(1)</script>", /Description: /], ["description", '<b onclick="x">y</b>', /Description: /],
    ["spec_detail", "<b>open", /Specifications, row 1, Detail: /], ["status", "sold", /Availability: /], ["category", "phones", /Category: /],
    ["colour_hex", "red", /colour code like #1d1d1f/], ["colour_image", "../../etc/passwd", /Colours, row 1, Photo: /], ["colour_name", "Silver", /two colours have the same name/],
    ["colour_upload", "product-1", /no longer on the server/], ["feature_icon", "../x", /Feature bar, row 1, Icon: /],
  ];
  for (const [name, value, message] of cases) {
    const fields = await open("/admin/products/iphone-18-pro");
    fields.set(name, value);
    const res = await user.post("/admin/products/iphone-18-pro", send(fields));
    const problems = await problemsOf(res);
    assert.match(problems, message, `${name}=${value}`);
    assert.doesNotMatch(problems.replace(/<a href="#f-[a-z0-9_-]+">/g, ""), /<a |<script|<b /);
  }
  const taken = await newPhone(kit);
  for (const [slug, message] of [["iphone-18-pro", /already used/], ["iphone", /already used/], ["new", /already used/], ["about", /already used/], ["../x", /small letters/], ["A b", /small letters/], ["", /Page address/]]) {
    taken.set("slug", slug);
    assert.match(await problemsOf(await user.post("/admin/products/new", send(taken))), message, slug);
  }
  taken.set("slug", "testphone-1");
  taken.set("colour_upload", "", 2);
  assert.match(await problemsOf(await user.post("/admin/products/new", send(taken))), /add one before the product can appear/);
  taken.set("description", "My own words");
  taken.set("name", "");
  assert.match(await (await user.post("/admin/products/new", send(taken))).text(), /My own words/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM publishes WHERE what LIKE 'Add%'").get().n, 0);
});

const URL_18 = "/admin/products/iphone-18-pro";
/** B opens the product, A saves a change, then B saves. Returns the page B gets to. */
async function editedByTwo(kit, theirChange, myChange, { late = false } = {}) {
  const { app, user, repos, open } = kit;
  const mine = await open(URL_18);
  const theirs = await open(URL_18);
  theirChange(theirs);
  myChange(mine);
  if (!late) {
    assert.equal((await user.save(URL_18, send(theirs))).status, "deploying");
    const res = await user.post(URL_18, send(mine));
    assert.equal(res.status, 409);
    return res.text();
  }
  // A's change reaches main only after B's save has started.
  await app.publisher.sync();
  const [first, second] = await Promise.all([user.post(URL_18, send(theirs)), user.post(URL_18, send(mine))]);
  await app.publisher.idle();
  const jobs = [first, second].map((res) => app.publisher.get(Number(res.headers.get("location").split("/").pop())));
  const lost = jobs.find((job) => job.status === "failed");
  assert.match(lost.error, /Someone else changed this product/);
  const saved = await (await user.get(`/admin/saves/${lost.id}`)).text();
  assert.equal(repos.product("iphone-18-pro").stock_note === "Theirs", true);
  return (await user.get(/href="([^"]+)">Open my changes again/.exec(saved)[1])).text();
}

for (const late of [false, true]) {
  test(`two people changed the same field: theirs stays unless overwritten on purpose (${late ? "found while saving" : "found at once"})`, async (t) => {
    const kit = await setUp(t);
    const { user, repos } = kit;
    const page = await editedByTwo(kit, (f) => { f.set("stock_note", "Theirs"); f.set("capacities", "1TB"); }, (f) => { f.set("stock_note", "Mine"); f.set("brand", "My brand"); }, { late });
    assert.match(page, /Someone else changed this product while you were editing/);
    assert.match(page, /<h3>Line under availability<\/h3>[\s\S]*<pre>Theirs<\/pre>[\s\S]*<pre>Mine<\/pre>/);
    assert.match(page, /already in the form below: Options\./);
    assert.match(page, /name="overwrite" value="yes"[^>]*> <span>Overwrite their changes to: Line under availability </);
    const form = formFields(page);
    assert.deepEqual([form.get("stock_note"), form.get("brand"), form.get("capacities"), form.get("overwrite")], ["Mine", "My brand", "1TB", undefined]);

    // Just pressing save again, or any number of times, does not get past the question.
    const head = repos.head();
    const again = await user.post(URL_18, send(form));
    assert.equal(again.status, 400);
    const second = formFields(await again.text());
    assert.equal(second.get("stock_note"), "Mine");
    assert.equal((await user.post(URL_18, send(second))).status, 400);
    assert.equal(repos.head(), head);
    assert.equal(repos.product("iphone-18-pro").stock_note, "Theirs");

    second.push(["overwrite", "yes"]);
    assert.equal((await user.save(URL_18, send(second))).status, "deploying");
    const { stock_note, brand, capacities } = repos.product("iphone-18-pro");
    assert.deepEqual([stock_note, brand, capacities], ["Mine", "My brand", ["1TB"]]);
  });
}

test("undoing a change of theirs that I was shown also needs the tick; putting their text back does not", async (t) => {
  const kit = await setUp(t);
  const { user, repos } = kit;
  const page = await editedByTwo(kit, (f) => { f.set("stock_note", "Theirs"); f.set("capacities", "1TB"); }, (f) => f.set("stock_note", "Mine"));
  const form = formFields(page);
  form.set("stock_note", "Theirs");
  form.set("capacities", "256GB\r\n512GB\r\n1TB\r\n2TB");
  const res = await user.post(URL_18, send(form));
  assert.equal(res.status, 400);
  assert.match(await res.text(), /<span>Overwrite their changes to: Options </);
  form.set("capacities", "1TB");
  form.set("brand", "My brand");
  assert.equal((await user.save(URL_18, send(form))).status, "deploying");
  assert.deepEqual([repos.product("iphone-18-pro").stock_note, repos.product("iphone-18-pro").brand], ["Theirs", "My brand"]);
});

test("two people changed different fields: both are kept", async (t) => {
  const kit = await setUp(t);
  const { user, repos } = kit;
  const photo = await kit.upload("product");
  const page = await editedByTwo(kit, (f) => { f.set("stock_note", "Theirs"); f.drop("listing", "iphone"); f.push(["listing", "accessories"]); },
    (f) => { f.set("brand", "Mine"); f.set("colour_upload", photo, 0); f.push(["listing", "products-mac"]); });
  assert.doesNotMatch(page, /name="overwrite"/);
  assert.match(page, /Nothing of theirs is lost/);
  assert.equal((await user.save(URL_18, send(formFields(page)))).status, "deploying");
  const { stock_note, brand, listings } = repos.product("iphone-18-pro");
  assert.deepEqual([stock_note, brand, listings.map((l) => l.listing).sort()], ["Theirs", "Mine", ["accessories", "products-iphone", "products-mac"]]);
});

test("a new photo over a photo or colour they changed is a conflict, and a third change asks again", async (t) => {
  const kit = await setUp(t);
  const { user, repos, open } = kit;
  const photo = await kit.upload("product");
  const page = await editedByTwo(kit, (f) => f.set("colour_hex", "#123456", 0), (f) => f.set("colour_upload", photo, 0));
  assert.match(page, /<h3>Colours and photos<\/h3>[\s\S]*Black, #123456[\s\S]*Black, #3c3c3c, new photo/);
  const mine = formFields(page);
  assert.equal(mine.get("colour_upload"), photo);
  mine.push(["overwrite", "yes"]);

  const third = await open(URL_18);
  third.set("colour_hex", "#654321", 0);
  assert.equal((await user.save(URL_18, send(third))).status, "deploying");
  const res = await user.post(URL_18, send(mine));
  assert.equal(res.status, 409, "the tick was for the change they had seen");
  assert.match(await res.text(), /#654321/);
  assert.equal(repos.product("iphone-18-pro").colours[0].hex, "#654321");
});

test("every problem links to its field, and the field says it too", async (t) => {
  const { user, open } = await setUp(t);
  const fields = await open(URL_18);
  fields.set("spec_detail", "<b>open", 1);
  fields.set("colour_name", "Silver", 0);
  fields.set("box_items", "");
  fields.set("seo_title", "x".repeat(70));
  fields.set("feature_title", "", 2);
  for (const name of ["colour_image", "gallery_image"]) fields.set(name, "", 2);
  const html = await (await user.post(URL_18, send(fields))).text();
  const list = /data-errors>[\s\S]*?<ul>([\s\S]*?)<\/ul>/.exec(html)[1];
  const links = [...list.matchAll(/<a href="#(f-[^"]+)">/g)].map((m) => m[1]);
  assert.equal((list.match(/<li>/g)).length, links.length, "all of them are links");
  for (const id of ["f-spec_detail-1", "f-colour_name-1", "f-box_items", "f-seo_title", "f-feature_title-2", "f-colour_image-2"]) assert.ok(links.includes(id), id);
  for (const id of links) {
    assert.equal(html.split(` id="${id}"`).length, 2, `${id} is there once`);
    assert.match(html, new RegExp(` id="${id}" aria-invalid="true" aria-describedby="${id.replace("f-", "e-")}"`));
    assert.match(html, new RegExp(`<small class="error" id="${id.replace("f-", "e-")}">[^<]{5}`));
  }
  assert.equal(html.match(/aria-invalid/g).length, new Set(links).size, "and nothing else is marked");
});

test("a form without its starting point, or a draft of another product, is not used", async (t) => {
  const kit = await setUp(t);
  const { user, open, repos } = kit;
  const head = repos.head();
  for (const base of [null, "", "null", "{}", '{"slug":"iphone-18-pro"}', "x"]) {
    const fields = await open(URL_18);
    if (base === null) fields.drop("base"); else fields.set("base", base);
    assert.equal((await user.post(URL_18, send(fields))).status, 400, String(base));
  }
  const wrong = await open("/admin/products/ipad-mini-7");
  assert.equal((await user.post(URL_18, send(wrong))).status, 400);
  assert.equal(repos.head(), head);
});

test("saving a product without a change makes no commit", async (t) => {
  const { user, repos, open } = await setUp(t);
  const head = repos.head();
  assert.equal((await user.post("/admin/products/ipad-mini-7/show")).status, 303);
  assert.match(await (await user.get("/admin/products/ipad-mini-7")).text(), /Add a photo and save before showing/);
  assert.equal((await user.save("/admin/products/iphone-18-pro", send(await open("/admin/products/iphone-18-pro")))).status, "unchanged");
  assert.equal(repos.head(), head);
});

test("placement: ticking adds a tile, and the order page moves them", async (t) => {
  const { user, repos, open } = await setUp(t);
  const fields = await open("/admin/products/iphone-18-pro");
  fields.push(["listing", "accessories"]);
  assert.equal((await user.save("/admin/products/iphone-18-pro", send(fields))).status, "deploying");
  assert.match(repos.page("products/accessories/index.html"), /products\/iphone-18-pro\//);

  const url = "/admin/products/order?listing=products-iphone";
  const page = await (await user.get(url)).text();
  const keys = [...page.matchAll(/name="tile" value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...keys].sort(), ["iphone-17-pro", "iphone-18-pro", "tile:0"]);
  const version = /name="version" value="([^"]+)"/.exec(page)[1];
  const wanted = ["tile:0", "iphone-17-pro", "iphone-18-pro"];
  const order = wanted.map((key) => ["tile", key]);
  assert.match((await user.save(url, [["version", version], ...order.slice(1)])).error, /incomplete/);
  assert.match((await user.save(url, [["version", "old"], ...order])).error, /changed after you opened/);
  assert.equal((await user.save(url, [["version", version], ...order])).status, "deploying");
  const html = repos.page("products/index.html");
  const at = ["iPhone 16 Pro", "iPhone 17 Pro", "iPhone 18 Pro"].map((name) => html.indexOf(`>${name}<`));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], String(at));
  assert.equal((await user.get("/admin/products/order?listing=nope")).status, 404);
});

test("a hand-written page with the same address blocks a new product", async (t) => {
  const kit = await setUp(t);
  kit.repos.pushFromElsewhere("src/pages/products/testphone-1.astro", "<h1>Special</h1>");
  const job = await kit.user.save("/admin/products/new", send(await newPhone(kit)));
  assert.match(job.error, /already uses that address/);
  assert.match(await (await kit.user.get(`/admin/saves/${job.id}`)).text(), new RegExp(`/admin/products/new\\?draft=${job.id}`));
  assert.equal((await kit.open(`/admin/products/new?draft=${job.id}`)).get("slug"), "testphone-1");
});
