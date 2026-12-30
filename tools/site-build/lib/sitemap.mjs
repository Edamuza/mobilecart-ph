import config from "../config.json" with { type: "json" };
import { productPath } from "./product-model.mjs";

/** Static pages, listing pages, then products by address. A listing page is as new as the newest product on it. */
export function renderSitemap({ products }, posts = []) {
  const listings = config.listing_pages.map((page) => ({
    path: page.path,
    lastmod: [page.lastmod, ...products.filter((product) => product.listings.some((entry) => page.listings.includes(entry.listing))).map((product) => product.lastmod)].sort().at(-1),
  }));
  const productPages = products
    .map((product) => ({ path: productPath(product.slug), lastmod: product.lastmod }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const blog = posts.map(({ id, data }) => ({
    path: `blog/${id}/`, lastmod: data.updated ?? data.published,
  }));
  if (blog.length) blog.unshift({ path: "blog/", lastmod: blog.map(page => page.lastmod).sort().at(-1) });
  const urls = [...config.static_pages, ...listings, ...productPages, ...blog]
    .map(({ path, lastmod }) => `  <url><loc>${config.origin}/${path}</loc><lastmod>${lastmod}</lastmod></url>\n`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("")}</urlset>\n`;
}
