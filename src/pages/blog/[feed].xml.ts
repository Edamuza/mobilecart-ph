import type { APIRoute } from "astro";
import { escapeText } from "../../../tools/site-build/lib/html.mjs";
import { blogDescription, getPosts, postPath } from "../../lib/blog.mjs";
import { config } from "../../lib/catalog.mjs";

export async function getStaticPaths() {
  const { published } = await getPosts();
  return published.length ? [{ params: { feed: "rss" } }] : [];
}

export const GET: APIRoute = async () => {
  const { published } = await getPosts();
  const items = published.map(({ id, data }) => {
    const url = config.origin + postPath(id);
    return `    <item>
      <title>${escapeText(data.title)}</title>
      <link>${url}</link>
      <guid>${url}</guid>
      <pubDate>${new Date(data.published).toUTCString()}</pubDate>
      <description>${escapeText(data.summary)}</description>
    </item>`;
  });
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>MobileCart PH Blog</title>
    <link>${config.origin}/blog/</link>
    <atom:link href="${config.origin}/blog/rss.xml" rel="self" type="application/rss+xml" />
    <description>${escapeText(blogDescription)}</description>
    <language>en-PH</language>
${items.join("\n")}
  </channel>
</rss>
`, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
};
