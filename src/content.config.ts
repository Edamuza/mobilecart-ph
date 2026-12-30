import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createSatteriMarkdownProcessor } from "@astrojs/markdown-satteri";
import { parse } from "yaml";
import { defineCollection } from "astro:content";
import { file } from "astro/loaders";
import { z } from "astro/zod";
import catalog from "../data/products.json";
import productSchema from "../data/schema/product.schema.json";
import { schemaProblems } from "../tools/site-build/lib/schema.mjs";
import { checkCatalog, config } from "./lib/catalog.mjs";

// Keep each ordered document together, including its defaults or summary.
function documentLoader(path: string, parser = JSON.parse) {
  // Astro's file loader logs a missing file and continues. An absent catalog must fail.
  if (!existsSync(path)) throw new Error(`Missing ${path}`);
  return file(path, { parser: (text) => ({ site: parser(text) }) });
}

const products = defineCollection({
  loader: documentLoader("data/products.json"),
  // Reuse the admin's JSON Schema rules, including strict keys and vetted inline HTML.
  schema: z.unknown().superRefine((data, ctx) => {
    const report = (message: string) => ctx.addIssue({ code: "custom", message });
    const errors = schemaProblems(data, productSchema);
    if (errors.length) errors.forEach(report);
    else checkCatalog(data, report);
  }),
});

const text = z.string().refine((s) => s.trim().length > 0);
const date = z.union([z.iso.date(), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]);
const https = z.url({ protocol: /^https$/ });
const review = z.looseObject({
  id: z.string().regex(/^[a-z0-9-]{3,80}$/),
  source: z.enum(["google", "facebook", "link", "web"]),
  platform: z.enum(["google", "facebook"]).optional(),
  author: text,
  text,
  date,
  rating: z.int().min(1).max(5).nullish(),
  recommends: z.boolean().nullish(),
  hidden: z.boolean(),
  order: z.int(),
  pages: z.array(z.string().regex(/^(\*|[a-z0-9]+(-[a-z0-9]+)*)$/)),
}).refine((r) => r.rating != null || r.recommends != null, "Missing rating or recommendation");

const reviews = defineCollection({
  loader: existsSync("data/reviews.json")
    ? documentLoader("data/reviews.json")
    : documentLoader("data/products.json", (raw) => JSON.parse(raw).reviews),
  schema: z.object({
    summary: z.object({
      rating: z.number().min(0).max(5),
      count: z.int().nonnegative(),
      as_of: date,
      read_url: https,
      write_url: https,
    }),
    reviews: z.array(review).refine(
      (items) => new Set(items.map((r) => r.id)).size === items.length,
      "Duplicate review ID",
    ),
  }),
});

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Expected a lowercase hyphenated slug");
const sentences = new Intl.Segmenter("en-PH", { granularity: "sentence" });
const postSchema = z.strictObject({
  title: text,
  seo_title: text.max(60).optional(),
  description: text.max(160),
  summary: text.refine(value => [...sentences.segment(value)].length <= 3, "Use 1–3 sentences"),
  status: z.enum(["draft", "published"]),
  published: z.iso.date().optional(),
  updated: z.iso.date().optional(),
  author: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("organization"), name: z.literal("MobileCart PH") }),
    z.strictObject({ type: z.literal("person"), name: text, role: text.optional(), url: https.optional() }),
  ]).optional(),
  cover: z.strictObject({
    image: text, alt: text, width: z.int().positive(), height: z.int().positive(),
  }).optional(),
  related_products: z.array(slug).default([]),
  related_posts: z.array(slug).default([]),
  faq: z.array(z.strictObject({ q: text, a: text })).default([]),
}).superRefine((post, ctx) => {
  if (post.status === "published" && !post.published) {
    ctx.addIssue({ code: "custom", path: ["published"], message: "Published posts require a published date" });
  }
  if (post.updated && post.published && post.updated < post.published) {
    ctx.addIssue({ code: "custom", path: ["updated"], message: "updated must be on or after published" });
  }
  if (!post.seo_title && post.title.length > 60) {
    ctx.addIssue({ code: "custom", path: ["seo_title"], message: "Supply a seo_title of at most 60 characters for this title" });
  }
});

function readPost(filePath: string) {
  const source = readFileSync(filePath, "utf8");
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (!match) throw new Error(`${filePath}: missing YAML front matter`);
  const body = source.slice(match[0].length);
  if (!body.trim()) throw new Error(`${filePath}: missing Markdown body`);
  // Disallow literal tags even in Markdown contexts that would escape them as text.
  if (/<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/i.test(body)) throw new Error(`${filePath}: Raw HTML is not allowed`);
  // Core YAML keeps dates as strings so invalid days cannot roll over into the next month.
  return { body, data: parse(match[1]) };
}

function blogImage(image: string, id: string) {
  return image.startsWith(`/assets/images/blog/${id}/`) &&
    /^\/assets\/images\/blog\/[a-z0-9-]+\/(?:[\w-]+\/)*[\w-]+\.[\w]+$/.test(image);
}

// Astro's Markdown processor exposes both the source tree (including raw HTML)
// and the resolved HTML tree (including reference links and images).
function postMarkdown(drafts: Set<string>) {
  return createSatteriMarkdownProcessor({
    syntaxHighlight: false,
    smartypants: false,
    mdastPlugins: [{
      name: "post-source",
      html() { throw new Error("Raw HTML is not allowed"); },
      heading(node) {
        if (![2, 3].includes(node.depth)) throw new Error("Use only ## and ### headings in the body");
      },
    }],
    hastPlugins: [{
      name: "post-elements",
      element: {
        filter: [],
        visit(node, ctx) {
          const { id, faq } = ctx.data.astro.frontmatter;
          if (faq && !["p", "a"].includes(node.tagName)) throw new Error("FAQ answers allow only text and links");
          if (node.tagName === "table") {
            ctx.wrapNode(node, {
              type: "element", tagName: "div", children: [],
              properties: { className: ["blog-table"], tabIndex: 0, role: "region", ariaLabel: "Table" },
            });
          }
          if (node.tagName === "img") {
            if (!blogImage(String(node.properties.src), id) || !String(node.properties.alt ?? "").trim()) {
              throw new Error(`Images need alt text and a path under /assets/images/blog/${id}/`);
            }
          }
          if (node.tagName !== "a") return;
          const url = new URL(String(node.properties.href), `${config.origin}/blog/${id}/`);
          if (!["https:", "http:", "mailto:", "tel:"].includes(url.protocol)) throw new Error("Unsafe link protocol");
          if (url.origin !== config.origin) ctx.setProperty(node, "rel", "noopener");
          else if (url.pathname.startsWith("/blog/") && drafts.has(url.pathname.split("/")[2])) {
            ctx.replaceNode(node, node.children);
          }
        },
      },
    }],
  });
}

const posts = defineCollection({
  schema: postSchema,
  loader: {
    name: "blog-posts",
    async load({ store, parseData, watcher, logger }) {
      const dir = resolve(process.env.BLOG_POSTS_DIR || "content/posts");
      async function sync() {
        const files = existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith(".md")).sort() : [];
        const drafts = new Set<string>();
        const entries = new Map<string, { data: z.infer<typeof postSchema>; body: string }>();
        for (const file of files) {
          const id = file.slice(0, -3);
          if (!slug.safeParse(id).success) throw new Error(`Invalid post slug in ${file}`);
          const filePath = join(dir, file);
          const post = readPost(filePath);
          const data = await parseData({ id, filePath, data: post.data });
          if (data.status === "draft") drafts.add(id);
          // A local review build (BLOG_DRAFTS=1, never used by CI or the admin) may show unfinished posts as published.
          else if (process.env.BLOG_DRAFTS !== "1" && (post.body + JSON.stringify(post.data)).includes("[CLIENT")) {
            throw new Error(`${filePath}: a published post still has a [CLIENT: …] note; fill it in or keep the post as a draft`);
          }
          entries.set(id, { data, body: post.body });
        }
        store.clear();
        if (!entries.size) return;
        const productIds = new Set(catalog.products.map(p => p.slug));
        const markdown = await postMarkdown(drafts);
        for (const [id, { data, body }] of entries) {
          try {
            for (const slug of data.related_products) {
              if (!productIds.has(slug)) throw new Error(`Unknown related product: ${slug}`);
            }
            for (const slug of data.related_posts) {
              if (!entries.has(slug)) throw new Error(`Unknown related post: ${slug}`);
            }
            const image = data.cover?.image;
            // Fixtures can reuse a checked-in catalog photo without adding public blog assets.
            const fixture = dir === resolve("scripts/fixtures/posts") &&
              /^\/assets\/images\/products\/[\w-]+\.webp$/.test(image ?? "");
            if (image && !fixture && !blogImage(image, id)) throw new Error(`Invalid cover path: ${image}`);
            // A leading thematic break must not be parsed as a second front matter block.
            const { code } = await markdown.render("\n" + body, { frontmatter: { id } });
            for (const item of data.faq) {
              item.a = (await markdown.render(item.a, { frontmatter: { id, faq: true } })).code;
            }
            store.set({ id, data, body, rendered: { html: code } });
          } catch (error) {
            throw new Error(`${id}.md: ${error instanceof Error ? error.message : error}`);
          }
        }
      }
      await sync();
      if (watcher) {
        watcher.add(dir);
        watcher.on("all", (_, path) => {
          if (dirname(path) === dir && path.endsWith(".md")) {
            sync().catch(error => logger.error(error.message));
          }
        });
      }
    },
  },
});

export const collections = { products, reviews, posts };
