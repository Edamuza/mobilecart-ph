#!/usr/bin/env node
// Writes the product pages, listing tiles, sitemap and the About page's reviews
// from data/products.json and data/reviews.json.
// See README.md in this folder.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { config, loadProducts, loadReviews, TOOL_DIR } from "./lib/data.mjs";
import { DataError } from "./lib/errors.mjs";
import { Images } from "./lib/images.mjs";
import { renderListingPage } from "./lib/listing-page.mjs";
import { markers, replaceBlock } from "./lib/markers.mjs";
import { renderProductPage } from "./lib/product-page.mjs";
import { productPath } from "./lib/product-model.mjs";
import { renderReviewsBlock } from "./lib/reviews.mjs";
import { renderSitemap } from "./lib/sitemap.mjs";

const REPO = resolve(TOOL_DIR, "../..");
const USAGE = "usage: node tools/site-build/build.mjs [--only <slug>] [--prune] [--check]";
const readIfPresent = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const readTemplate = (name) => readFileSync(join(TOOL_DIR, "templates", `${name}.html.tmpl`), "utf8");

export const templates = { product: readTemplate("product"), reviews: readTemplate("reviews"), reviewsBlock: readTemplate("reviews-block") };

/** Product pages on disk that no product in the data stands behind. Listing pages and unrelated files are not product pages. */
function orphanedSlugs(root, slugs) {
  const listingPaths = config.listing_pages.map((page) => page.path);
  return readdirSync(join(root, "products"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !slugs.has(entry.name) && !listingPaths.includes(productPath(entry.name)))
    .map((entry) => entry.name)
    .filter((slug) => readIfPresent(join(root, productPath(slug), "index.html"))?.includes('<body class="page-pdp">'))
    .sort();
}

/**
 * Builds the site in `root`. Everything is rendered before the first write, so
 * bad data (DataError) leaves the files as they were.
 *
 * @param {{ root?: string, only?: string, prune?: boolean, check?: boolean }} options
 *   only: just this product's page, not the listings, the About reviews or the sitemap.
 *   prune: delete pages of products that are no longer in the data.
 *   check: change nothing, report what would change.
 * @returns {{ written: string[], deleted: string[], unchanged: number, orphaned: string[], warnings: string[] }}
 */
export function build({ root = REPO, only, prune = false, check = false } = {}) {
  const images = new Images(root);
  const data = loadProducts(root, images);
  const site = { defaults: data.defaults, reviews: loadReviews(root, data), images, templates };
  const slugs = new Set(data.products.map((product) => product.slug));
  const orphans = orphanedSlugs(root, slugs).filter((slug) => !only || slug === only);
  if (only && !slugs.has(only) && !(prune && orphans.length)) throw new DataError([`there is no product ${only} in data/products.json`]);

  const pages = new Map();
  const warnings = [];
  for (const product of data.products) {
    if (!only || product.slug === only) pages.set(`${productPath(product.slug)}index.html`, renderProductPage(product, site));
  }
  if (!only) {
    for (const page of config.listing_pages) {
      const file = `${page.path}index.html`;
      const html = readIfPresent(join(root, file));
      if (html === null) throw new DataError([`${file} does not exist`]);
      pages.set(file, renderListingPage(page, html, data, images));
    }
    for (const name of config.review_pages) {
      const file = `${name}/index.html`;
      const html = readIfPresent(join(root, file));
      const [open, close] = markers("reviews", name);
      // The page is hand-written: without the block it still works, but its reviews no longer follow the data.
      if (!html?.includes(open) && !html?.includes(close)) warnings.push(`${file} has no ${open} … ${close} block, so its reviews are not kept up to date`);
      else pages.set(file, replaceBlock(html, "reviews", name, renderReviewsBlock(name, site.reviews, data.defaults.reviews, templates.reviewsBlock), file));
    }
    pages.set("sitemap.xml", renderSitemap(data));
  }

  const written = [...pages.keys()].filter((file) => readIfPresent(join(root, file)) !== pages.get(file));
  if (!check) {
    for (const file of written) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), pages.get(file));
    }
    if (prune) for (const slug of orphans) rmSync(join(root, productPath(slug)), { recursive: true });
  }
  const folders = orphans.map(productPath);
  return { written, deleted: prune ? folders : [], unchanged: pages.size - written.length, orphaned: prune ? [] : folders, warnings };
}

function main() {
  let options;
  try {
    options = parseArgs({ options: { only: { type: "string" }, prune: { type: "boolean" }, check: { type: "boolean" } } }).values;
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  try {
    const result = build(options);
    console.log(JSON.stringify(result));
    for (const folder of result.orphaned) console.error(`${folder} has no product in data/products.json: run with --prune to delete it`);
    for (const warning of result.warnings) console.error(warning);
    if (!options.check || !(result.written.length + result.deleted.length + result.warnings.length)) return 0;
    console.error(`${result.written.length} file(s) are out of date, ${result.deleted.length} folder(s) should be deleted, ${result.warnings.length} warning(s): run without --check`);
    return 1;
  } catch (error) {
    if (!(error instanceof DataError)) throw error;
    console.log(JSON.stringify({ errors: error.problems }));
    console.error(error.message);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
