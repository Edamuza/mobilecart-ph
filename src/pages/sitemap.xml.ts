import type { APIRoute } from "astro";
import { createRequire } from "node:module";
import { getPosts } from "../lib/blog.mjs";
import { getProducts } from "../lib/site.mjs";

// Keep the generator's config.json lookup relative to its original module after bundling.
const require = createRequire(process.cwd() + "/package.json");
const { renderSitemap } = require("./tools/site-build/lib/sitemap.mjs");

export const GET: APIRoute = async () => {
  return new Response(renderSitemap(await getProducts(), (await getPosts()).published), {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
};
