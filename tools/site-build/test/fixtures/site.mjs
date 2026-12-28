// A small site for the tests: the frozen data in this folder, cut-down
// hand-written pages, and the real generator and site check. It never reads
// data/, products/ or product photos, which change with every admin save.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { config } from "../../lib/data.mjs";
import { markers } from "../../lib/markers.mjs";

const REPO = resolve(import.meta.dirname, "../../../..");
/** Code and design files the pages need. Nothing the admin writes. */
const FROM_REPO = [
  ".github/scripts/check_site.py", "tools/site-build", "data/schema", "assets/css", "assets/js",
  "assets/images/brand", "assets/images/icons", "assets/images/about",
  "assets/images/products/placeholder.svg", "assets/images/pdp/why-store.webp",
];

/** The start of a WebP file of this size: all the generator reads of one. */
function webp(width, height) {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF\0\0\0\0WEBPVP8X", "latin1");
  bytes.writeUIntLE(width - 1, 24, 3);
  bytes.writeUIntLE(height - 1, 27, 3);
  return bytes;
}

const block = (kind, name) => `    ${markers(kind, name).join("\n    ")}\n`;

const pageHtml = (path, body = "") => `<!DOCTYPE html>
<html lang="en-PH"><head><title>Page /${path}</title><meta name="description" content="Test page" /><link rel="canonical" href="${config.origin}/${path}" />
  <script type="application/ld+json">
  {"@context": "https://schema.org", "@graph": [
    {"@type": "ItemList", "@id": "${config.origin}/${path}#products", "name": "Products", "numberOfItems": 0, "itemListElement": []}
  ]}
  </script>
</head><body>
${body}</body></html>
`;

/** A built copy of the fixture site in a temp folder that goes away with the test `t`. */
export function fixtureSite(t) {
  const root = mkdtempSync(join(tmpdir(), "site-build-"));
  t.after(() => rmSync(root, { recursive: true }));

  const site = {
    root,
    read: (path) => readFileSync(join(root, path), "utf8"),
    write(path, content) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    },
    remove: (path) => rmSync(join(root, path)),
    /** Changes a JSON file in place. */
    edit(path, change) {
      const data = JSON.parse(site.read(path));
      change(data);
      site.write(path, `${JSON.stringify(data, null, 2)}\n`);
    },
    addPhoto(base) {
      site.write(`assets/images/products/${base}.webp`, webp(1360, 1360));
      site.write(`assets/images/products/${base}-680.webp`, webp(680, 680));
    },
    addBoxPhoto(base) {
      site.write(`assets/images/pdp/box/${base}.webp`, webp(1120, 1352));
      site.write(`assets/images/pdp/box/${base}-560.webp`, webp(560, 676));
    },
    build(...args) {
      const run = spawnSync(process.execPath, ["tools/site-build/build.mjs", ...args], { cwd: root, encoding: "utf8" });
      return { code: run.status, stderr: run.stderr, ...JSON.parse(run.stdout || "{}") };
    },
    checkSite: () => spawnSync("python3", [".github/scripts/check_site.py"], { cwd: root, encoding: "utf8" }).stdout.trim(),
    /** Every page and the sitemap, to compare before and after. */
    pages: () => Object.fromEntries(
      readdirSync(root, { recursive: true })
        .filter((path) => path === "sitemap.xml" || (path.endsWith(".html") && !path.startsWith("tools")))
        .map((path) => [path, site.read(path)])),
  };

  for (const part of FROM_REPO) cpSync(join(REPO, part), join(root, part), { recursive: true });
  for (const name of ["products", "reviews"]) site.write(`data/${name}.json`, readFileSync(join(import.meta.dirname, `${name}.json`)));
  const { products, extra_tiles: extraTiles } = JSON.parse(site.read("data/products.json"));
  for (const { box, ...rest } of [...products, ...extraTiles]) {
    if (box?.image) site.addBoxPhoto(box.image);
    for (const [, base] of JSON.stringify(rest).matchAll(/"(?:hover_)?image":"([^"]+)"/g)) site.addPhoto(base);
  }
  for (const { path } of config.static_pages) {
    site.write(`${path}index.html`, pageHtml(path, config.review_pages.map((name) => (path === `${name}/` ? block("reviews", name) : "")).join("")));
  }
  for (const { path, listings } of config.listing_pages) site.write(`${path}index.html`, pageHtml(path, listings.map((name) => block("tiles", name)).join("")));

  const first = site.build();
  if (first.code !== 0) throw new Error(`the fixture site does not build: ${first.stderr}`);
  return site;
}
