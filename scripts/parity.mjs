#!/usr/bin/env node
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { decodeEntities } from "../tools/site-build/lib/html.mjs";

const { values: { golden, dist, page, "with-blog": withBlog } } = parseArgs({
  options: {
    golden: { type: "string", default: "/private/tmp/claude-501/swarm-astro/golden" },
    dist: { type: "string", default: "dist" },
    page: { type: "string" },
    "with-blog": { type: "boolean" },
  },
});

const normalize = (text) => text.replace(/\s+/g, " ").trim();
const unique = (values) => [...new Set(values)].sort();
const origin = "https://mobilecart.ph/";
const pagePath = (file) => "/" + file.replace(/(^|\/)index\.html$/, "$1");

function pages(root) {
  return new Set(readdirSync(root, { recursive: true }).filter((file) => file.endsWith(".html")));
}

function attributes(input) {
  const attrs = Object.create(null);
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const [, key, double, single, bare] of input.matchAll(pattern)) {
    attrs[key.toLowerCase()] = decodeEntities(double ?? single ?? bare ?? "");
  }
  return attrs;
}

// Tokenize only the markup used by this site. Keep quoted '>' characters inside
// tags, skip comments, and consume script/style bodies without parsing HTML in them.
function* tokens(html) {
  const pattern = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([\w:-]+)((?:"[^"]*"|'[^']*'|[^'">])*)>|[^<]+|</g;
  let match;
  while ((match = pattern.exec(html))) {
    const [whole, closing, name, rest] = match;
    if (!name) {
      if (!whole.startsWith("<!")) yield { text: decodeEntities(whole) };
      continue;
    }
    const tag = name.toLowerCase();
    const attrs = attributes(rest);
    let raw;
    if (!closing && ["script", "style", "title", "textarea"].includes(tag)) {
      const end = new RegExp("</" + tag + "\\s*>", "ig");
      end.lastIndex = pattern.lastIndex;
      const close = end.exec(html);
      if (!close) throw new Error(`Unclosed <${tag}>`);
      raw = html.slice(pattern.lastIndex, close.index);
      pattern.lastIndex = end.lastIndex;
    }
    yield { tag, attrs, closing, raw };
  }
}

function extract(html, file) {
  const base = new URL(pagePath(file), origin);
  const url = (value) => value === undefined ? null : new URL(value, base).href;
  const srcset = (value) => value === undefined ? null : value.split(",").map((item) => {
    const [src, ...size] = item.trim().split(/\s+/);
    return [url(src), ...size];
  });
  // The old site hand-bumped versions (style.css?v=12); the Astro build content-hashes
  // instead (style.3772d1f5.css). Compare the file an address points at, not the address.
  const plain = (address) => address && address.replace(/[?#].*$/, "")
    .replace(/^(.*\/assets\/(?:css|js|fonts)\/[^/]+)\.[0-9a-f]{8}(\.[a-z0-9]+)$/, "$1$2");

  const result = { lang: null, title: [], canonical: [], "JSON-LD": [], headings: [] };
  const body = [], links = [], images = [], scripts = [], styles = [];
  let inBody = false, heading, hidden = 0;
  const stack = [];
  const voidTags = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
  const addText = (text) => {
    if (!inBody || hidden) return;
    body.push(text);
    if (heading) heading.push(text);
  };
  for (const { tag, attrs, text, closing, raw } of tokens(html)) {
    if (text !== undefined) {
      addText(text);
      continue;
    }
    if (tag === "body") inBody = !closing;
    if (closing) {
      if (heading && /^h[123]$/.test(tag)) {
        result.headings.push([tag, normalize(heading.join(""))]);
        heading = null;
      }
      if (stack.at(-1)?.tag === tag && stack.pop().hide) hidden--;
      continue;
    }
    if (!voidTags.has(tag) && raw === undefined) {
      const hide = "hidden" in attrs || tag === "template" || tag === "noscript"
        || /(?:^|;)\s*display\s*:\s*none\b/i.test(attrs.style ?? "");
      if (hide) hidden++;
      stack.push({ tag, hide });
    }
    if (tag === "html") result.lang = attrs.lang;
    if (tag === "title") result.title.push(normalize(decodeEntities(raw)));
    if (tag === "meta") {
      const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
      if (/^(description$|robots$|og:|twitter:)/.test(key)) {
        const isUrl = /^(og:url|og:image|twitter:image)$/.test(key);
        (result[key] ??= []).push(isUrl ? url(attrs.content) : attrs.content);
      }
    }
    if (tag === "link") {
      const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
      if (rel.includes("canonical")) result.canonical.push(url(attrs.href));
      if (rel.includes("stylesheet")) styles.push(plain(url(attrs.href)));
    }
    if (tag === "script") {
      if (attrs.src !== undefined) scripts.push(plain(url(attrs.src)));
      if (attrs.type?.toLowerCase() === "application/ld+json") result["JSON-LD"].push(JSON.parse(raw));
    }
    if (tag === "a" && attrs.href !== undefined) links.push(url(attrs.href));
    if (tag === "img") images.push(JSON.stringify([
      url(attrs.src), srcset(attrs.srcset), attrs.alt ?? null,
      url(attrs["data-src"]), srcset(attrs["data-srcset"]),
    ]));
    if (/^h[123]$/.test(tag)) heading = [];
    if (tag === "br") addText(" ");
    if (tag === "textarea") addText(decodeEntities(raw));
  }
  return {
    ...result, body: normalize(body.join(" ")), links: unique(links),
    images: unique(images).map(JSON.parse), scripts: unique(scripts), stylesheets: unique(styles),
  };
}

function sitemap(xml) {
  const entries = new Map();
  for (const [, block] of xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/gi)) {
    const loc = block.match(/<loc>([^<]+)<\/loc>/i)?.[1].trim();
    const date = block.match(/<lastmod>([^<]+)<\/lastmod>/i)?.[1].trim();
    if (!loc || !date || entries.has(loc)) throw new Error("Missing or duplicate sitemap entry or lastmod");
    entries.set(decodeEntities(loc), date);
  }
  if (!entries.size) throw new Error("Empty sitemap");
  return entries;
}

// Report one mismatch per field, showing the first divergent value even for a long page.
function difference(a, b, path = "") {
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!isDeepStrictEqual(a[key], b[key])) return difference(a[key], b[key], path + "." + key);
    }
  }
  const left = String(JSON.stringify(a)), right = String(JSON.stringify(b));
  let i = 0;
  while (i < left.length && left[i] === right[i]) i++;
  const sample = (s) => s.slice(Math.max(0, i - 30), i + 60);
  return `${path}: ${sample(left)} != ${sample(right)}`;
}

function check() {
  const expected = pages(golden), actual = pages(dist);
  // Opt in only for builds with published posts. Still check every original page.
  if (withBlog) {
    if (!actual.has("blog/index.html")) throw new Error("Missing blog index");
    for (const file of actual) if (file.startsWith("blog/")) actual.delete(file);
  }
  let files = unique([...expected, ...actual]);
  if (page !== undefined) {
    const path = page.replace(/^\/+|\/+$/g, "");
    const file = path.endsWith(".html") ? path : (path ? path + "/" : "") + "index.html";
    files = files.filter((f) => f === file);
    if (!files.length) throw new Error(`Unknown page: ${page}`);
  }

  let equal = 0;
  for (const file of files) {
    const label = pagePath(file);
    if (!expected.has(file) || !actual.has(file)) {
      console.error(label, expected.has(file) ? "missing page" : "extra page");
      continue;
    }
    try {
      const read = (root) => {
        let html = readFileSync(join(root, file), "utf8");
        if (withBlog && root === dist) {
          const link = '<a href="/blog/">Blog</a>';
          const header = html.match(/<header\b.*?<\/header>/s)?.[0];
          const footer = html.match(/<footer\b.*?<\/footer>/s)?.[0];
          if (!header?.includes(link) || !footer?.includes(link)) throw new Error("Missing Blog link");
          html = html.replace(link, "").replace(`<li>${link}</li>`, "");
        }
        return extract(html, file);
      };
      const a = read(golden), b = read(dist);
      const fields = unique([...Object.keys(a), ...Object.keys(b)]);
      const changed = fields.filter((key) => !isDeepStrictEqual(a[key], b[key]));
      for (const key of changed) console.error(label, key + difference(a[key], b[key]));
      if (!changed.length) equal++;
    } catch (error) {
      console.error(label, error.message);
    }
  }
  console.log(`${equal}/${files.length} pages equal`);
  if (equal !== files.length) process.exitCode = 1;
  if (page !== undefined) return;
  for (const file of ["sitemap.xml", "robots.txt"]) {
    try {
      const read = (root) => {
        const bytes = readFileSync(join(root, file));
        if (file !== "sitemap.xml") return bytes;
        const entries = sitemap(bytes.toString());
        if (withBlog && root === dist) {
          for (const url of entries.keys()) if (url.startsWith(origin + "blog/")) entries.delete(url);
        }
        return entries;
      };
      if (!isDeepStrictEqual(read(golden), read(dist))) throw new Error("different");
      console.log(file, "equal");
    } catch (error) {
      console.error(file, error.message);
      process.exitCode = 1;
    }
  }
}

try {
  check();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
