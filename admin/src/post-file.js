/* The format of a blog post, content/posts/<slug>.md: YAML front matter with a
   fixed set of fields, then Markdown. This reads the part of YAML that such a
   file needs and refuses the rest by line, so nothing is ever misread. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const POSTS_DIR = "content/posts";
const POST_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/**
 * Every field there is. A list or text that the file leaves out is empty; an author or cover is null.
 * `photo` is not in the file: it tells one cover photo from another, see readPost in posts.js.
 */
export const EMPTY_POST = {
  slug: "", title: "", seo_title: "", description: "", summary: "", status: "draft", published: "", updated: "",
  author: null, cover: null, related_products: [], related_posts: [], faq: [], body: "", photo: null,
};

/** Why a file is not a post. The message is safe to show. */
export class PostError extends Error {}

export const cleanBody = (text) => text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();

/* ---------- YAML ---------- */

const ESCAPES = { 0: "\0", a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r", e: "\x1b", " ": " ", '"': '"', "/": "/", "\\": "\\", N: "\x85", _: "\xa0", L: "\u2028", P: "\u2029" };
const DOUBLE = /^"((?:[^"\\]|\\[^\n])*)"/;
const SINGLE = /^'((?:[^']|'')*)'/;

/** Front matter as plain objects and lists; every value in it is text, or null when nothing was written. */
function readYaml(lines) {
  let at = 0;
  const fail = (what) => { throw new PostError(`line ${at + 2}: ${what}`); }; // line 1 is the opening ---
  const indentOf = (line) => /^ */.exec(line)[0].length;
  const isItem = (line) => /^ *-(?: |$)/.test(line);
  /** To the next line that says something. False at the end. */
  const more = () => {
    while (at < lines.length && /^\s*(?:#.*)?$/.test(lines[at])) at += 1;
    if (at < lines.length && /^ *\t/.test(lines[at])) fail("indent with spaces, not tabs");
    return at < lines.length;
  };

  function quoted(text) {
    const double = DOUBLE.exec(text);
    if (double) {
      const value = double[1].replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(.))/g, (whole, x, u, U, short) => {
        if (short !== undefined) return Object.hasOwn(ESCAPES, short) ? ESCAPES[short] : fail(`${whole} is not a known escape`);
        const code = parseInt(x ?? u ?? U, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : fail(`${whole} is not a character`);
      });
      return { value, rest: text.slice(double[0].length) };
    }
    const single = SINGLE.exec(text);
    if (single) return { value: single[1].replaceAll("''", "'"), rest: text.slice(single[0].length) };
    return fail("text in quotes is not closed");
  }

  const plain = (text) => (text === "~" || text === "null" ? null : text);

  /** [a, "b"] or { name: a, other: "b" }, with nothing nested in it. */
  function flow(text) {
    const isMap = text[0] === "{";
    const end = isMap ? "}" : "]";
    const items = [];
    let rest = text.slice(1).trimStart();
    while (!rest.startsWith(end)) {
      const name = isMap ? /^([A-Za-z_]\w*):\s+/.exec(rest) : null;
      if (isMap && !name) fail("this group in { } cannot be read, write each of its fields on a line of its own");
      if (name) rest = rest.slice(name[0].length);
      let value;
      if (/^["']/.test(rest)) ({ value, rest } = quoted(rest));
      else {
        [value] = /^[^,[\]{}#"']*/.exec(rest);
        rest = rest.slice(value.length);
        if (!value.trim() || value.includes(": ")) fail(`the part in ${text[0]} ${end} cannot be read, put its texts in double quotes`);
        value = plain(value.trim());
      }
      items.push(name ? [name[1], value] : value);
      rest = rest.trimStart();
      if (rest.startsWith(",")) rest = rest.slice(1).trimStart();
      else if (!rest.startsWith(end)) fail(`the part in ${text[0]} ${end} needs commas between its items and must be closed`);
    }
    if (!/^.\s*(?:#.*)?$/.test(rest)) fail(`nothing may follow the closing ${end}`);
    return isMap ? Object.fromEntries(items) : items;
  }

  /** The lines under "key: |" (kept as they are) or "key: >" (joined into paragraphs). */
  function blockText(style, parent) {
    const own = [];
    let indent = 0;
    for (; at < lines.length; at += 1) {
      if (!lines[at].trim()) { own.push(""); continue; }
      indent ||= indentOf(lines[at]);
      if (indent <= parent || indentOf(lines[at]) < indent) break;
      own.push(lines[at].slice(indent));
    }
    const text = own.join("\n").trim();
    return style === "|" ? text : text.replace(/(\n+)/g, (breaks) => (breaks.length === 1 ? " " : breaks.slice(1)));
  }

  /** What follows "key:" on its line, or in the lines below it. Leaves `at` on the next line to read. */
  function valueOf(text, indent, inList = false) {
    if (!text || text.startsWith("#")) {
      at += 1;
      if (!more()) return null;
      const deeper = indentOf(lines[at]);
      // A list may start right under its name, without being indented.
      if (isItem(lines[at]) && (inList ? deeper > indent : deeper >= indent)) return list(deeper);
      return deeper > indent ? map(deeper) : null;
    }
    const block = /^([|>])[+-]?\s*(?:#.*)?$/.exec(text);
    if (block) { at += 1; return blockText(block[1], indent); }
    // Text may go on in the lines below, further to the right; a line break in it is a space.
    while (lines[at + 1]?.trim() && indentOf(lines[at + 1]) > indent) {
      if (text.endsWith("\\")) fail("a line cannot end with \\");
      at += 1;
      text += ` ${lines[at].trim()}`;
    }
    let value;
    if (/^["']/.test(text)) {
      const read = quoted(text);
      if (!/^\s*(?:#.*)?$/.test(read.rest)) fail("nothing may follow text in quotes");
      value = read.value;
    } else if (/^[[{]/.test(text)) value = flow(text);
    else {
      const bare = text.replace(/\s+#.*$/, "").trim();
      if (/^[}&*!%@`|>?,\]]|^-(?: |$)|: |:$/.test(bare)) fail("put this text in double quotes");
      value = plain(bare);
    }
    at += 1;
    if (more() && indentOf(lines[at]) > indent) fail("this line is indented too far");
    return value;
  }

  function map(indent) {
    const out = {};
    while (more() && indentOf(lines[at]) === indent && !isItem(lines[at])) {
      const match = /^([A-Za-z_]\w*):(?:\s+([^\n]*))?$/.exec(lines[at].slice(indent).trimEnd());
      if (!match) fail('expected "name: value"');
      if (Object.hasOwn(out, match[1])) fail(`"${match[1]}" is there twice`);
      out[match[1]] = valueOf(match[2]?.trim() ?? "", indent);
    }
    return out;
  }

  function list(indent) {
    const out = [];
    while (more() && indentOf(lines[at]) === indent && isItem(lines[at])) {
      // "- q: x" is a map that starts two columns further on.
      const inner = lines[at].slice(0, indent) + " " + lines[at].slice(indent + 1);
      if (/^ *[A-Za-z_]\w*:(?:\s|$)/.test(inner)) {
        lines[at] = inner;
        out.push(map(indentOf(inner)));
      } else out.push(valueOf(inner.trim(), indent, true));
    }
    return out;
  }

  const out = map(0);
  if (more()) fail("this line does not fit under the one above it");
  return out;
}

/* ---------- The fields ---------- */

const kindOf = (value) => (Array.isArray(value) ? "list" : value && typeof value === "object" ? "map" : "text");
function expect(value, kind, where) {
  if (value !== null && kindOf(value) !== kind) throw new PostError(`${where}: must be ${{ list: "a list", map: "a group of fields", text: "one text" }[kind]}`);
  return value;
}
/** Reads a map with exactly these text fields; those left out are "". */
function texts(map, names, where) {
  for (const name of Object.keys(map)) if (!names.includes(name)) throw new PostError(`${where}${name}: is not a field of a post`);
  return Object.fromEntries(names.map((name) => [name, expect(map[name] ?? "", "text", where + name)]));
}
const TEXTS = ["title", "seo_title", "description", "summary", "status", "published", "updated"];
const GROUPS = ["author", "cover", "related_products", "related_posts", "faq"];

/** The post in the text of its file. Throws a PostError when it cannot be read; whether its content is right is checked by post-form.js. */
export function parsePost(slug, text) {
  const file = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)([\s\S]*)$/.exec(text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
  if (!file) throw new PostError("the file must start with its fields between two lines of ---");
  const raw = readYaml((file[1] ?? "").split("\n"));
  const group = (name) => { const value = raw[name] ?? null; delete raw[name]; return value; };
  const [author, cover, products, posts, faq] = GROUPS.map(group);
  const slugs = (value, name) => (expect(value, "list", name) ?? []).map((item) => expect(item ?? "", "text", name));
  const size = (value) => (/^\d{1,6}$/.test(value) ? Number(value) : 0);
  const image = expect(cover, "map", "cover") && texts(cover, ["image", "alt", "width", "height"], "cover.");
  return {
    slug, ...texts(raw, TEXTS, ""),
    author: expect(author, "map", "author") && texts(author, ["type", "name", "role", "url"], "author."),
    cover: image && { ...image, width: size(image.width), height: size(image.height) },
    related_products: slugs(products, "related_products"),
    related_posts: slugs(posts, "related_posts"),
    faq: (expect(faq, "list", "faq") ?? []).map((item) => texts(expect(item ?? {}, "map", "faq"), ["q", "a"], "faq.")),
    body: cleanBody(file[2]),
  };
}

// JSON's double quotes and escapes mean the same in YAML. The two line breaks that JSON leaves as they are must not break a line here.
const quote = (text) => JSON.stringify(text).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
// A slug such as 2027 or null would be read as something other than text.
const slugList = (slugs) => `[${slugs.map((slug) => (/^(?:\d.*|null|true|false|yes|no|on|off|y|n)$/.test(slug) ? quote(slug) : slug)).join(", ")}]`;

/** The file of a post, the same text for the same post every time. Empty fields are left out. */
export function formatPost(post) {
  const lines = ["---"];
  const put = (indent, name, value) => { if (value) lines.push(`${indent}${name}: ${value}`); };
  const text = (indent, name, value) => put(indent, name, value && quote(value));
  for (const name of ["title", "seo_title", "description", "summary"]) text("", name, post[name]);
  for (const name of ["status", "published", "updated"]) put("", name, post[name]);
  if (post.author) {
    lines.push("author:");
    put("  ", "type", post.author.type);
    for (const name of ["name", "role", "url"]) text("  ", name, post.author[name]);
  }
  if (post.cover) {
    lines.push("cover:");
    put("  ", "image", post.cover.image);
    text("  ", "alt", post.cover.alt);
    put("  ", "width", post.cover.width);
    put("  ", "height", post.cover.height);
  }
  for (const name of ["related_products", "related_posts"]) if (post[name].length) put("", name, slugList(post[name]));
  if (post.faq.length) lines.push("faq:", ...post.faq.flatMap(({ q, a }) => [`  - q: ${quote(q)}`, `    a: ${quote(a)}`]));
  return `${lines.join("\n")}\n---\n\n${post.body}\n`;
}

/** Every post, by address. One that cannot be read is { slug, error }. */
export function readPosts(repoDir) {
  let names;
  try { names = readdirSync(path.join(repoDir, POSTS_DIR)); } catch { return []; }
  return names.map((name) => POST_FILE.exec(name)?.[1]).filter(Boolean).sort().map((slug) => {
    try {
      return parsePost(slug, readFileSync(path.join(repoDir, POSTS_DIR, `${slug}.md`), "utf8"));
    } catch (error) {
      if (error instanceof PostError) return { slug, error: error.message };
      throw error;
    }
  });
}
