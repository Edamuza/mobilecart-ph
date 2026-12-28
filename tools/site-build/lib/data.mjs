// Reads the site's data and refuses it when a page built from it would be
// wrong: field rules come from the JSON Schema, the rest is checked here.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataError } from "./errors.mjs";
import { allImages, mainImage, productPath } from "./product-model.mjs";
import { schemaProblems } from "./schema.mjs";

export const TOOL_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const config = JSON.parse(readFileSync(join(TOOL_DIR, "config.json"), "utf8"));

function readJson(root, path) {
  let text;
  try {
    text = readFileSync(join(root, path), "utf8");
  } catch (error) {
    throw new DataError([`${path} cannot be read: ${error.code}`]);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new DataError([`${path} is not valid JSON: ${error.message}`]);
  }
}

/** Names used more than once in a list. */
const repeated = (names) => [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];

function productProblems(product, root, images) {
  const problems = [];
  const colours = product.colours.map((colour) => colour.name);
  problems.push(...repeated(colours).map((name) => `colour ${name} is listed twice`));
  if (colours.length ? !colours.includes(product.default_colour) : product.default_colour !== null) {
    problems.push(colours.length ? `default_colour must be one of ${colours.join(", ")}` : "default_colour must be null when there are no colours");
  }
  for (const { colour } of product.gallery ?? []) {
    if (colour && !product.colours.some((known) => known.name === colour && known.image)) problems.push(`gallery shows colour ${colour}, which has no photo`);
  }
  for (const { icon } of product.features) {
    if (!existsSync(join(root, `assets/images/icons/${icon}.svg`))) problems.push(`there is no icon assets/images/icons/${icon}.svg`);
  }
  problems.push(...repeated(product.listings.map((entry) => entry.listing)).map((name) => `is in listing ${name} twice`));
  for (const entry of product.listings) {
    if (!entry.image && !mainImage(product)) problems.push(`listing ${entry.listing} needs an image: the product has no photo`);
  }
  const photos = [...allImages(product), product.seo.share_image?.image, ...product.listings.flatMap((entry) => [entry.image, entry.hover_image])];
  problems.push(...imageProblems(images, "product", photos), ...imageProblems(images, "box", [product.box.image]));
  return problems.map((problem) => `products/${product.slug}: ${problem}`);
}

function imageProblems(images, kind, bases) {
  const problems = [];
  for (const base of new Set(bases.filter(Boolean))) {
    try {
      images.get(kind, base);
    } catch (error) {
      problems.push(error.message);
    }
  }
  return problems;
}

/** data/products.json, checked. Throws DataError listing every problem. */
export function loadProducts(root, images) {
  const data = readJson(root, "data/products.json");
  const invalid = schemaProblems(data, readJson(root, "data/schema/product.schema.json"));
  if (invalid.length) throw new DataError(invalid.map((problem) => labelProduct(problem, data)));

  const slugs = data.products.map((product) => product.slug);
  const listingPaths = config.listing_pages.map((page) => page.path);
  const pages = new Set([...listingPaths, ...slugs.map(productPath)]);
  const problems = [
    ...repeated(slugs).map((slug) => `two products have the slug ${slug}`),
    ...slugs.filter((slug) => listingPaths.includes(productPath(slug))).map((slug) => `the slug ${slug} is taken by a listing page`),
    ...slugs.filter((slug) => config.review_pages.includes(slug)).map((slug) => `the slug ${slug} is taken: it stands for the page /${slug}/ in data/reviews.json`),
    ...data.products.flatMap((product) => productProblems(product, root, images)),
    ...data.extra_tiles.flatMap((tile) => [
      ...(pages.has(tile.href) ? [] : [`links to ${tile.href}, which does not exist`]),
      ...imageProblems(images, "product", [tile.image, tile.hover_image]),
    ].map((problem) => `extra tile "${tile.name}" in ${tile.listing}: ${problem}`)),
  ];
  if (problems.length) throw new DataError(problems);
  return data;
}

/** "products[3].name: ..." says little to a reader; add the slug. */
function labelProduct(problem, data) {
  const index = /^products\[(\d+)\]/.exec(problem)?.[1];
  const slug = index === undefined ? null : data.products[index]?.slug;
  return typeof slug === "string" ? `${problem} (${slug})` : problem;
}

/** The reviews to show: data/reviews.json, or the copy in products.json until that file exists. */
export function loadReviews(root, products) {
  const file = existsSync(join(root, "data/reviews.json")) ? "data/reviews.json" : null;
  const data = file ? readJson(root, file) : products.reviews;
  const problems = [];
  const need = (valid, message) => valid || problems.push(`${file ?? "data/products.json reviews"}: ${message}`);
  const summary = data.summary ?? {};
  need(summary.rating >= 0 && summary.rating <= 5, "summary.rating must be 0 to 5");
  need(Number.isInteger(summary.count), "summary.count must be a whole number");
  need(isMonthOrDay(summary.as_of), "summary.as_of must be a month like 2026-12");
  for (const key of ["read_url", "write_url"]) need(/^https:\/\//.test(summary[key]), `summary.${key} must be an https address`);
  need(Array.isArray(data.reviews), "reviews must be a list");
  for (const [index, review] of (Array.isArray(data.reviews) ? data.reviews : []).entries()) {
    const at = `reviews[${index}]`;
    need(typeof review.author === "string" && review.author.trim(), `${at}.author is missing`);
    need(typeof review.text === "string" && review.text.trim(), `${at}.text is missing`);
    need(isMonthOrDay(review.date), `${at}.date must be a date like 2026-12-28`);
    need(Array.isArray(review.pages), `${at}.pages must be a list of slugs, ${config.review_pages.join(", ")} or ["*"]`);
    need(Number.isInteger(review.rating) ? review.rating >= 1 && review.rating <= 5 : typeof review.recommends === "boolean", `${at} needs a rating from 1 to 5 or recommends true/false`);
  }
  if (problems.length) throw new DataError(problems);
  return data;
}

const isMonthOrDay = (value) => /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(value);
