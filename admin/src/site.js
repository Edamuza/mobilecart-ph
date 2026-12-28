import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { config } from "../../tools/site-build/lib/data.mjs";

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Pages under products/ that list products instead of describing one.
export const LISTING_PAGES = new Set(["accessories", "ipad", "iphone", "mac"]);
/** Hand-written pages with a block of reviews, by the name that data/reviews.json uses for them: "about" -> "About page". */
export const REVIEW_PAGES = new Map(config.review_pages.map((name) => [name, `${name[0].toUpperCase()}${name.slice(1)} page`]));

function scan(repoDir) {
  const pages = new Set(["/"]);
  const add = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !SLUG.test(entry.name)) continue;
      if (readdirSync(path.join(dir, entry.name)).includes("index.html")) pages.add(`${prefix}${entry.name}/`);
    }
  };
  add(repoDir, "/");
  add(path.join(repoDir, "products"), "/products/");
  const { products } = JSON.parse(readFileSync(path.join(repoDir, "data/products.json"), "utf8"));
  return { pages, products: new Map(products.map((p) => [p.slug, p.name])), at: Date.now() };
}

/** What pages and products exist, re-read at most once a minute. */
export function createSite(repoDir) {
  let cache = null;
  const get = () => (cache && Date.now() - cache.at < 60_000 ? cache : (cache = scan(repoDir)));
  return {
    get pages() { return get().pages; },
    /** Map of slug -> product name. */
    get products() { return get().products; },
    /** Everywhere a review can be shown: name in data/reviews.json -> name for people. */
    get reviewPlaces() { return new Map([...REVIEW_PAGES, ...get().products]); },
    refresh() { cache = null; },
  };
}
