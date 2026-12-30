// node --test tools/site-build/test/*.test.mjs
// Runs on the frozen data in fixtures/, never on the live data: an admin save
// must not be able to fail these.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { decodeEntities, escapeName, inlineHtmlProblem, toPlainText } from "../lib/html.mjs";
import { Images } from "../lib/images.mjs";
import { listingTiles } from "../lib/listing-page.mjs";
import { allImages, galleryPictures, mainImage } from "../lib/product-model.mjs";
import { schemaProblems } from "../lib/schema.mjs";
import { renderSitemap } from "../lib/sitemap.mjs";

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const fixture = () => readJson("fixtures/products.json");
const schema = readJson("../../../data/schema/product.schema.json");

test("the schema accepts good data and says what is wrong with bad data", () => {
  assert.deepEqual(schemaProblems(fixture(), schema), []);
  const cases = [
    [/products\[0\]\.slug: .*does not match/, (data) => (data.products[0].slug = "../../about")],
    [/products\[0\]: is missing "specs"/, (data) => delete data.products[0].specs],
    [/unknown field "price"/, (data) => (data.products[0].price = 1)],
    [/<script> is not allowed/, (data) => (data.products[0].description = "Hi <script>alert(1)</script>")],
    [/is not allowed/, (data) => (data.products[0].specs[0].detail = '<b onclick="x">Hi</b>')],
    [/never closed/, (data) => (data.products[0].stock_note = "<b>Hi")],
    [/bare & must be written/, (data) => (data.products[0].features[0].title = "Fast & cool")],
    [/lastmod.*must be a date/, (data) => (data.products[0].lastmod = "2026-02-30")],
  ];
  for (const [reason, change] of cases) {
    const data = fixture();
    change(data);
    assert.match(schemaProblems(data, schema).join("\n"), reason);
  }
  assert.throws(() => schemaProblems(1, { maximum: 3 }), /keyword maximum is not supported/, "a rule is never skipped silently");
});

test("inline HTML and entities", () => {
  assert.equal(inlineHtmlProblem("Fast &amp; <b>cool</b><br />x&sup2;"), null);
  assert.equal(toPlainText("Fast &amp; <b>cool</b><br />11&quot;"), 'Fast & cool 11"');
  assert.equal(decodeEntities("&nope; &#233; &rsquo;"), "&nope; é ’");
  assert.equal(escapeName('iPad 11" — <new>'), "iPad 11&quot; &mdash; &lt;new&gt;");
});

test("photos follow the default colour, or the gallery", () => {
  const product = { name: "X", default_colour: "Blue", colours: [{ name: "Red", image: "x-red" }, { name: "Grey", image: null }, { name: "Blue", image: "x" }] };
  assert.equal(mainImage(product), "x");
  assert.deepEqual(allImages(product), ["x", "x-red"]);
  assert.deepEqual(galleryPictures(product).map((picture) => picture.alt), ["X in Blue", "X in Red"]);
  const plain = { name: "Y", default_colour: null, colours: [] };
  assert.equal(mainImage({ ...plain, gallery: [{ image: "y", alt: "Y" }] }), "y");
  assert.equal(mainImage(plain), null);
});

test("listing tiles are in order; a tile without a page of its own has no slug", () => {
  const tiles = listingTiles("iphone", fixture());
  assert.deepEqual(tiles.map((tile) => [tile.name, tile.slug]), [["iPhone 17 Pro", "iphone-17-pro"], ["iPhone 17", "iphone-17"], ["iPhone Air", "iphone-air"], ["iPhone 16 Pro", undefined]]);
  assert.deepEqual([tiles[0].href, tiles[3].href], ["products/iphone-17-pro/", "products/iphone-17-pro/"]);
  assert.deepEqual(listingTiles("mac", fixture()), []);
});

test("the sitemap has every page, and a listing is as new as its newest product", () => {
  const data = fixture();
  data.products.find((product) => product.slug === "iphone-air").lastmod = "2099-01-15";
  const xml = renderSitemap(data);
  const lastmod = (path) => new RegExp(`<loc>https://mobilecart\\.ph/${path}</loc><lastmod>(.*?)<`).exec(xml)?.[1];
  for (const path of ["products/iphone-air/", "products/iphone/", "products/"]) assert.equal(lastmod(path), "2099-01-15", path);
  assert.notEqual(lastmod("products/mac/"), "2099-01-15");
  for (const path of ["", "about/", "contact/", "privacy/", ...data.products.map((product) => `products/${product.slug}/`)]) assert.ok(lastmod(path), path);
});

test("picture sizes come from the files", (t) => {
  const root = mkdtempSync(join(tmpdir(), "site-data-"));
  t.after(() => rmSync(root, { recursive: true }));
  const put = (path, content) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content); };
  const webp = (width, height) => {
    const bytes = Buffer.alloc(30);
    bytes.write("RIFF\0\0\0\0WEBPVP8X", "latin1");
    bytes.writeUIntLE(width - 1, 24, 3);
    bytes.writeUIntLE(height - 1, 27, 3);
    return bytes;
  };
  put("assets/images/pdp/box/x.webp", webp(1120, 1352));
  put("assets/images/pdp/box/x-560.webp", webp(560, 676));
  put("assets/images/products/y.webp", "not a picture");
  const images = new Images(root);
  assert.deepEqual(images.get("box", "x"), { path: "assets/images/pdp/box/x.webp", width: 1120, height: 1352, smallPath: "assets/images/pdp/box/x-560.webp", smallWidth: 560 });
  assert.throws(() => images.get("product", "x"), /image file assets\/images\/products\/x\.webp does not exist/);
  assert.throws(() => images.get("product", "y"), /cannot be read/);
});
