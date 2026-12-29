/* Stands in for `npm run build` in most tests: writes a bare dist/ in the current
   folder from data/, public/ and the .html files in src/pages/. It refuses bad data
   in the words Astro uses. One test in publish.test.js runs the real build. */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import config from "../../../tools/site-build/config.json" with { type: "json" };
import { escapeName, escapeText } from "../../../tools/site-build/lib/html.mjs";
import { listingTiles } from "../../../tools/site-build/lib/listing-page.mjs";
import { allImages, productPath } from "../../../tools/site-build/lib/product-model.mjs";
import { schemaProblems } from "../../../tools/site-build/lib/schema.mjs";
import { renderSitemap } from "../../../tools/site-build/lib/sitemap.mjs";
import { pageHtml } from "./page-html.js";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const data = readJson("data/products.json");
const { reviews } = readJson("data/reviews.json");

const problems = schemaProblems(data, readJson("data/schema/product.schema.json"));
for (const { slug, features } of data.products) {
  for (const { icon } of features) if (!existsSync(`public/assets/images/icons/${icon}.svg`)) problems.push(`products/${slug}/: missing icon ${icon}`);
}
if (problems.length) {
  console.error(["[InvalidContentEntryDataError] products → site data does not match collection schema.", "", ...problems.map((problem) => `  ****: ${problem}`), "", "  Stack trace:", "    at stub"].join("\n"));
  process.exit(1);
}

const put = (file, content) => {
  mkdirSync(path.dirname(path.join("dist", file)), { recursive: true });
  writeFileSync(path.join("dist", file), content);
};
const reviewsOn = (page) => reviews.filter((review) => !review.hidden && review.pages.some((name) => name === "*" || name === page)).map((review) => `<p>${escapeText(review.text)}</p>`).join("");
const photo = (base) => (base ? `<img src="/assets/images/products/${base}.webp" srcset="/assets/images/products/${base}-680.webp 680w">` : "");

cpSync("public", "dist", { recursive: true });
cpSync("src/pages", "dist", { recursive: true, filter: (file) => !/\.(astro|js)$/.test(file) });
for (const name of config.review_pages) {
  const file = `${name}/index.html`;
  put(file, readFileSync(`src/pages/${file}`, "utf8").replace("</body>", `${reviewsOn(name)}</body>`));
}
for (const { path: page, listings } of config.listing_pages) {
  put(`${page}index.html`, pageHtml(page, listings.flatMap((listing) => listingTiles(listing, data))
    .map((tile) => `<a href="/${tile.href}">${photo(tile.image)}${photo(tile.hover_image)}<p>${escapeName(tile.name)}</p></a>`).join("\n")));
}
for (const product of data.products) {
  const box = product.box.image && `<img src="/assets/images/pdp/box/${product.box.image}.webp">`;
  put(`${productPath(product.slug)}index.html`, pageHtml(productPath(product.slug),
    `<p>${product.description}</p>${allImages(product).map(photo).join("")}${photo(product.seo.share_image?.image)}${box ?? ""}${reviewsOn(product.slug)}`,
    escapeText(product.seo.title)));
}
put("sitemap.xml", renderSitemap(data));
