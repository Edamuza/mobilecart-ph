import { renderSitemap } from "../../tools/site-build/lib/sitemap.mjs";
import { getProducts } from "../lib/site.mjs";

export const GET = async () => new Response(renderSitemap(await getProducts()));
