import { globSync } from "node:fs";
import { getCollection } from "astro:content";
import { config } from "./catalog.mjs";
import store from "./store.json" with { type: "json" };
import { toPlainText } from "../../tools/site-build/lib/html.mjs";
import { productPath, tileDefaults } from "../../tools/site-build/lib/product-model.mjs";

const absolute = path => new URL(path, config.origin).href;
const publisher = { "@type": "Organization", "@id": store["@id"], name: store.name };
export const postPath = id => `/blog/${id}/`;
export const blogCrumbs = [{ label: "Home", path: "/" }, { label: "Blog", path: "/blog/" }];
export const blogDescription = "Buying guides and shopping tips from MobileCart PH.";
const dateFormat = new Intl.DateTimeFormat("en-PH", { dateStyle: "long", timeZone: "UTC" });
export const dateLabel = date => dateFormat.format(new Date(date));

async function loadPosts() {
  // Astro warns on lookups of empty collections. No posts is a normal site state.
  const cwd = process.env.BLOG_POSTS_DIR || "content/posts";
  const all = globSync("*.md", { cwd }).length ? await getCollection("posts") : [];
  const published = all.filter(entry => entry.data.status === "published")
    .sort((a, b) => b.data.published.localeCompare(a.data.published) || a.id.localeCompare(b.id));
  return { published, pages: process.env.BLOG_DRAFTS === "1" ? all : published };
}

// Share one sorted list across the layouts, routes and feeds in a static build.
let buildPosts;
export function getPosts() {
  if (import.meta.env.DEV) return loadPosts();
  return buildPosts ??= loadPosts();
}

function breadcrumbs(crumbs) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map(({ label, path }, i) => ({
      "@type": "ListItem", position: i + 1, name: label, item: absolute(path),
    })),
  };
}

export function blogLayout(published) {
  const path = "/blog/";
  const url = absolute(path);
  const list = {
    "@type": "ItemList", "@id": url + "#posts", numberOfItems: published.length,
    itemListElement: published.map(({ id, data }, i) => ({
      "@type": "ListItem", position: i + 1, name: data.title, url: absolute(postPath(id)),
    })),
  };
  return {
    path, title: "Blog | MobileCart PH", bodyClass: "page-blog", description: blogDescription,
    graph: [
      { "@type": "Blog", name: "Blog", url, publisher, mainEntity: { "@id": list["@id"] } },
      list, breadcrumbs(blogCrumbs),
    ],
  };
}

export function postPage({ id, data }) {
  const { title, description, published, updated, author, cover, faq } = data;
  const path = postPath(id);
  const url = absolute(path);
  const crumbs = [...blogCrumbs, { label: title, path }];
  const graph = [{
    "@type": "BlogPosting", "@id": url + "#post", headline: title, description,
    mainEntityOfPage: url, datePublished: published, dateModified: updated ?? published,
    image: cover && absolute(cover.image), publisher,
    author: author?.type === "person"
      ? { "@type": "Person", name: author.name, url: author.url, jobTitle: author.role }
      : publisher,
  }, breadcrumbs(crumbs)];
  if (faq.length) graph.push({
    "@type": "FAQPage", "@id": url + "#faq",
    mainEntity: faq.map(({ q, a }) => ({
      "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: toPlainText(a) },
    })),
  });
  return {
    crumbs,
    layout: {
      path, title: data.seo_title ?? title, description, bodyClass: "page-blog", graph,
      ogType: "article", image: cover && { ...cover, path: cover.image },
      robots: data.status === "draft" ? "noindex, nofollow" : undefined,
    },
  };
}

export function relatedTiles(slugs, products) {
  return slugs.map(slug => {
    const product = products.find(item => item.slug === slug);
    return { ...tileDefaults(product), ...product.listings[0], href: productPath(slug) };
  });
}
