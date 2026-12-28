// node --test tools/site-build/test/*.test.mjs
// Runs on the frozen site in fixtures/, never on the live data: an admin save
// must not be able to fail these. That the committed pages match the live data
// is a separate check: build.mjs --check --prune.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fixtureSite } from "./fixtures/site.mjs";

const PRODUCTS = "data/products.json";
const REVIEWS = "data/reviews.json";

const newProduct = (changes = {}) => ({
  slug: "testphone-1",
  name: 'Testphone 1 6.1"',
  brand: "Apple",
  category: "iphone",
  status: "in_stock",
  stock_note: "Brand new, sealed, with 1 year Apple warranty",
  lastmod: "2027-01-15",
  badges: ["NEW RELEASE"],
  colours: [
    { name: "Black", hex: "#111111", image: "testphone-1-color-black" },
    { name: "Mist Blue", hex: "#a8bede", image: "testphone-1" },
  ],
  default_colour: "Mist Blue",
  capacities: ["256GB", "512GB"],
  features: [{ icon: "microchip", title: "Test chip", text: "Fast &amp; cool." }],
  description: "A phone that only exists in a test.",
  box: { image: "testphone-1", items: ["Testphone 1"], note: null },
  specs: [{ term: "Chip", detail: "Test chip" }],
  seo: { title: "Testphone 1, Brand New in Quezon City | MobileCart PH", description: "A phone that only exists in a test." },
  listings: [{ listing: "products-iphone", order: 5 }, { listing: "iphone", order: 45 }],
  ...changes,
});

const structuredData = (html, type) =>
  JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1])["@graph"].find((node) => node["@type"] === type);
const listed = (html) => structuredData(html, "ItemList").itemListElement.map((item) => item.name);
const tileNames = (html) => [...html.matchAll(/tile__name">(.*?)</g)].map((match) => match[1]);
const authors = (html) => [...html.matchAll(/<cite>(.*?)<\/cite>/g)].map((match) => match[1]);

test("a new product gets a valid page, tiles and a sitemap entry, and leaves no trace when removed", (t) => {
  const site = fixtureSite(t);
  const before = site.pages();
  assert.match(site.checkSite(), / 0 problems$/);
  for (const base of ["testphone-1", "testphone-1-color-black"]) site.addPhoto(base);
  site.addBoxPhoto("testphone-1");
  site.edit(PRODUCTS, (data) => data.products.push(newProduct()));

  const added = site.build();
  assert.equal(added.code, 0, added.stderr);
  assert.deepEqual(added.written.sort(), ["products/index.html", "products/iphone/index.html", "products/testphone-1/index.html", "sitemap.xml"]);
  assert.match(site.checkSite(), / 0 problems$/);

  const page = site.read("products/testphone-1/index.html");
  assert.match(page, /<h1 [^>]*>Testphone 1 6.1&quot;<\/h1>/);
  assert.match(page, /class="pdp-hero__art" src="..\/..\/assets\/images\/products\/testphone-1.webp"/);
  assert.equal(page.match(/class="pdp-thumb"/g).length, 2);
  assert.deepEqual(structuredData(page, "Product").color, ["Black", "Mist Blue"]);

  const shop = site.read("products/index.html");
  assert.equal(shop.match(/loading="eager"/g).length, 1);
  assert.match(shop.slice(0, shop.indexOf('loading="eager"')), /testphone-1/);
  // The iPhone 16 Pro tile opens another product's page, so it is not in the structured data.
  const category = site.read("products/iphone/index.html");
  assert.deepEqual(tileNames(category), ["Testphone 1 6.1&quot;", "iPhone 17 Pro", "iPhone 17", "iPhone Air", "iPhone 16 Pro"]);
  assert.deepEqual(listed(category), ['Testphone 1 6.1"', "iPhone 17 Pro", "iPhone 17", "iPhone Air"]);
  assert.match(site.read("sitemap.xml"), /products\/testphone-1\/<\/loc><lastmod>2027-01-15</);

  site.edit(PRODUCTS, (data) => data.products.pop());
  assert.deepEqual(site.build().orphaned, ["products/testphone-1/"]);
  assert.ok(existsSync(join(site.root, "products/testphone-1")));
  assert.deepEqual(site.build("--prune").deleted, ["products/testphone-1/"]);
  assert.ok(!existsSync(join(site.root, "products/testphone-1")));
  assert.deepEqual(site.pages(), before);
});

test("a product can have one photo and no colours, or no photo at all", (t) => {
  const site = fixtureSite(t);
  site.edit(PRODUCTS, (data) => {
    const plain = { colours: [], default_colour: null, capacities: [], box: { image: null, items: ["Thing"], note: "Note." }, listings: [] };
    data.products.push(
      newProduct({ ...plain, slug: "one-photo", category: "other", gallery: [{ image: "airpods-5", alt: "A thing" }], seo: { title: "One photo", description: "One" } }),
      newProduct({ ...plain, slug: "no-photo", status: "coming_soon", seo: { title: "No photo", description: "None" } }),
    );
  });
  const result = site.build();
  assert.equal(result.code, 0, result.stderr);
  assert.match(site.checkSite(), / 0 problems$/);
  const onePhoto = site.read("products/one-photo/index.html");
  assert.match(onePhoto, /pdp-hero__art" src="[^"]*airpods-5.webp"/);
  assert.doesNotMatch(onePhoto, /pdp-thumb|data-gallery-prev/);
  assert.equal(structuredData(onePhoto, "BreadcrumbList").itemListElement[1].item, "https://mobilecart.ph/products/");
  const noPhoto = site.read("products/no-photo/index.html");
  assert.match(noPhoto, /pdp-hero__art" src="[^"]*placeholder.svg"/);
  assert.match(noPhoto, />Coming Soon</);
  assert.equal(structuredData(noPhoto, "Product").image, undefined);
});

test("--check and --only", (t) => {
  const site = fixtureSite(t);
  const before = site.pages();
  assert.equal(site.build("--check", "--prune").code, 0);
  site.edit(PRODUCTS, (data) => {
    for (const slug of ["iphone-17", "iphone-air"]) data.products.find((product) => product.slug === slug).name += " (edited)";
  });
  const checked = site.build("--check");
  assert.equal(checked.code, 1);
  assert.ok(checked.written.includes("products/iphone-air/index.html"));
  assert.deepEqual(site.pages(), before);

  assert.deepEqual(site.build("--only", "iphone-17").written, ["products/iphone-17/index.html"]);
  assert.equal(site.read("products/iphone-air/index.html"), before["products/iphone-air/index.html"]);
  assert.equal(site.build("--only", "nope").code, 2);
  assert.equal(site.build("--nope").code, 2);
});

test("bad data is refused with the reason, and nothing is written", (t) => {
  const site = fixtureSite(t);
  const good = site.read(PRODUCTS);
  const before = site.pages();
  const cases = [
    [/slug.*does not match/, (data) => data.products.push(newProduct({ slug: "../../about" }))],
    [/is taken by a listing page/, (data) => data.products.push(newProduct({ slug: "mac" }))],
    [/slug about is taken/, (data) => data.products.push(newProduct({ slug: "about" }))],
    [/two products have the slug iphone-17/, (data) => data.products.push(newProduct({ slug: "iphone-17" }))],
    [/is missing "specs"/, (data) => delete data.products[0].specs],
    [/unknown field "price"/, (data) => (data.products[0].price = 1)],
    [/<script> is not allowed/, (data) => (data.products[0].description = "Hi <script>alert(1)</script>")],
    [/is not allowed/, (data) => (data.products[0].specs[0].detail = '<b onclick="x">Hi</b>')],
    [/never closed/, (data) => (data.products[0].stock_note = "<b>Hi")],
    [/bare & must be written/, (data) => (data.products[0].features[0].title = "Fast & cool")],
    [/image file .*testphone-1.*does not exist/, (data) => data.products.push(newProduct())],
    [/default_colour must be one of/, (data) => (data.products.find((product) => product.colours.length).default_colour = "Plaid")],
    [/there is no icon/, (data) => (data.products[0].features[0].icon = "rocket")],
    [/extra tile "iPhone 16 Pro".*does not exist/, (data) => (data.products = data.products.filter((product) => product.slug !== "iphone-17-pro"))],
    [/lastmod.*must be a date/, (data) => (data.products[0].lastmod = "2026-02-30")],
  ];
  for (const [reason, change] of cases) {
    site.write(PRODUCTS, good);
    site.edit(PRODUCTS, change);
    const result = site.build("--prune");
    assert.equal(result.code, 2, String(reason));
    assert.match(result.errors.join("\n"), reason);
    assert.deepEqual(site.pages(), before);
  }
  site.write(PRODUCTS, "{ nope");
  assert.match(site.build().errors[0], /not valid JSON/);
});

test("plain text fields cannot inject markup or template slots", (t) => {
  const site = fixtureSite(t);
  site.edit(PRODUCTS, (data) => {
    const product = data.products.find(({ slug }) => slug === "iphone-17");
    product.name = `</script><img src=x onerror="1"> $& {{name}}`;
    product.seo.description = '"><script>';
  });
  assert.equal(site.build().code, 0);
  const page = site.read("products/iphone-17/index.html");
  assert.doesNotMatch(page, /<img src=x|"><script>/);
  assert.match(page, /<h1 [^>]*>&lt;\/script&gt;&lt;img src=x onerror=&quot;1&quot;&gt; \$&amp; {{name}}<\/h1>/);
  assert.equal(structuredData(page, "Product").name, `</script><img src=x onerror="1"> $& {{name}}`);
});

test("reviews follow data/reviews.json on the product pages and the About page", (t) => {
  const site = fixtureSite(t);
  const everyone = ["gnocchi b33", "Chuck P.", "Angelica P.", "Jamila F."];
  const about = () => site.read("about/index.html");
  const product = (slug) => site.read(`products/${slug}/index.html`);
  assert.deepEqual(authors(about()), everyone);
  assert.deepEqual(authors(product("iphone-17")), everyone);
  assert.match(about(), /data-reveal-delay="390">\n {10}<figcaption><cite>Jamila F\./);

  site.edit(REVIEWS, ({ summary, reviews }) => {
    Object.assign(summary, { rating: 4.9, count: 260, as_of: "2027-01" });
    reviews[0].hidden = true;
    [reviews[1].order, reviews[2].order] = [reviews[2].order, reviews[1].order];
    reviews[3].pages = ["iphone-17"];
    reviews.push({ ...reviews[1], id: "about-only", author: "Ana Reyes", order: 50, pages: ["about"] });
  });
  assert.equal(site.build().code, 0);
  assert.deepEqual(authors(about()), ["Ana R.", "Angelica P.", "Chuck P."]);
  assert.deepEqual(authors(product("iphone-17")), ["Jamila F.", "Angelica P.", "Chuck P."]);
  assert.deepEqual(authors(product("iphone-air")), ["Angelica P.", "Chuck P."]);
  assert.match(about(), /Rated 4\.9 on Google from 260 reviews, as of January 2027\./);
  assert.match(product("iphone-air"), /Rated 4\.9 on Google · 260 reviews/);

  site.edit(REVIEWS, (data) => data.reviews.forEach((review) => (review.hidden = true)));
  assert.equal(site.build().code, 0);
  for (const page of [about(), product("iphone-17")]) assert.doesNotMatch(page, /reviews__track|<cite>/);

  site.edit(REVIEWS, (data) => (data.reviews[0].date = "yesterday"));
  assert.match(site.build().errors[0], /reviews\[0\].date/);
  site.remove(REVIEWS);
  assert.equal(site.build().code, 0);
  assert.deepEqual(authors(about()), ["gnocchi b33"], "falls back to the copy in products.json");
});

test("a review added by link is labelled with the site it is on", (t) => {
  const site = fixtureSite(t);
  const caption = (review) => {
    site.edit(REVIEWS, (data) => (data.reviews = [{ ...data.reviews[0], id: "link-1", source: "link", author: "Ana R.", date: "2026-11-02", text: "Ok <3", ...review }]));
    assert.equal(site.build().code, 0);
    const page = site.read("about/index.html");
    assert.match(page, /Ok &lt;3/);
    return { label: /<\/time>(.*?)<\/figcaption>/.exec(page)[1], track: /reviews__track"[^>]*aria-label="([^"]*)"/.exec(page)[1], page };
  };
  for (const url of ["https://maps.app.goo.gl/AbC123", "https://www.google.com.ph/maps/x", "https://share.google/x"]) {
    const { label, track } = caption({ source_url: url });
    assert.deepEqual([label, track], ["", "Google reviews of MobileCart PH"]);
  }
  const facebook = caption({ source_url: "https://m.facebook.com/ana/posts/1", rating: null, recommends: true });
  assert.deepEqual([facebook.label, facebook.track], [" · Facebook", "Reviews of MobileCart PH"]);
  assert.match(facebook.page, /<small>Recommends MobileCart PH<\/small>/);
  for (const url of ["https://google.com.example.org/x", "https://notfacebook.com/x", null]) assert.equal(caption({ source_url: url }).label, " · Web");
});

test("an About page without its reviews block still builds, but --check reports it", (t) => {
  const site = fixtureSite(t);
  const page = site.read("about/index.html");
  site.write("about/index.html", page.replace(/ *<!-- site-build:reviews:about -->.*<!-- \/site-build:reviews -->\n/s, ""));
  const built = site.build();
  assert.equal(built.code, 0);
  assert.match(built.warnings[0], /about\/index\.html has no/);
  assert.equal(site.build("--check").code, 1);

  site.write("about/index.html", page.replace("<!-- /site-build:reviews -->", ""));
  assert.match(site.build().errors[0], /needs exactly one/);
});
