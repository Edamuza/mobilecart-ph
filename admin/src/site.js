import { readFileSync } from "node:fs";
import path from "node:path";
import config from "../../tools/site-build/config.json" with { type: "json" };
import { readPosts } from "./post-file.js";

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Pages under products/ that list products instead of describing one.
export const LISTING_PAGES = new Set(["accessories", "ipad", "iphone", "mac"]);
/** Pages of their own with a block of reviews, by the name that data/reviews.json uses for them: "about" -> "About page". */
export const REVIEW_PAGES = new Map(config.review_pages.map((name) => [name, `${name[0].toUpperCase()}${name.slice(1)} page`]));

function scan(repoDir) {
  const { products } = JSON.parse(readFileSync(path.join(repoDir, "data/products.json"), "utf8"));
  const pages = new Set([...config.static_pages, ...config.listing_pages].map((page) => `/${page.path}`));
  for (const { slug } of products) pages.add(`/products/${slug}/`);
  const posts = readPosts(repoDir).filter((post) => post.status === "published");
  for (const page of posts.length ? ["", ...posts.map((post) => `${post.slug}/`)] : []) pages.add(`/blog/${page}`);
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
