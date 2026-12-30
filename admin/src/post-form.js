/* Turns the post form into a post and says what is wrong with it. The rules are
   those of src/content.config.ts, which checks every post again in the build. */
import { decodeEntities } from "../../tools/site-build/lib/html.mjs";
import { elements, LINK_TARGET, targets } from "./markdown.js";
import { createMerge } from "./merge.js";
import { cleanBody } from "./post-file.js";
import { DESCRIPTION_MAX, TITLE_MAX } from "./product-form.js";
import { SLUG } from "./site.js";

export const STATUSES = { draft: "Draft", published: "Published" };
export const COVER = { width: 1600, height: 900 };
const SLUG_MAX = 100;
const SUMMARY_MAX = 3;
const SENTENCES = new Intl.Segmenter("en-PH", { granularity: "sentence" });
// Used by the admin itself, or by the blog's own list.
const RESERVED = new Set(["new", "preview", "index"]);

export const imageFolder = (slug) => `/assets/images/blog/${slug}/`;
export const coverPath = (slug) => `${imageFolder(slug)}cover.webp`;
/** What the browser tab and search results show. */
export const searchTitle = (post) => post.seo_title || post.title;

/* ---------- Reading the form ---------- */

// Control characters are not allowed in YAML.
const visible = (value) => String(value ?? "").replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\0-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const line = (value) => visible(value).replace(/\s+/g, " ").trim();
const prose = (value) => visible(value).trim();

/** `chosen` in the order they had before, new ones after them. */
const inOrder = (before, chosen) => [...before.filter((slug) => chosen.includes(slug)), ...chosen.filter((slug, i) => !before.includes(slug) && chosen.indexOf(slug) === i)];

/**
 * Reads the form over `before`. Returns the post under the address it has now, `slug`, the address it should get,
 * and `uploads`, with `cover` naming a new photo waiting on the server.
 */
export function readPostForm(form, before, { today }) {
  const field = (name) => line(form.get(name));
  const slug = field("slug") || before.slug;
  const post = { ...structuredClone(before), slug: before.slug || slug };
  for (const name of ["title", "seo_title", "description", "status", "published", "updated"]) post[name] = field(name);
  post.summary = prose(form.get("summary"));
  post.body = cleanBody(visible(form.get("body")));

  if (post.status === "published" && !post.published) post.published = today;
  if (before.status === "published" && form.get("mark_updated") === "yes") post.updated = today;

  if (field("author") === "person") {
    post.author = { type: "person", name: field("author_name"), role: field("author_role"), url: field("author_url") };
  } else if (before.author?.type === "person") post.author = null;

  const uploads = {};
  const alt = field("cover_alt");
  if (form.get("cover_upload")) {
    uploads.cover = line(form.get("cover_upload"));
    post.cover = { image: coverPath(post.slug), alt, ...COVER };
  } else if (!form.get("cover_image")) {
    post.cover = null;
    post.photo = null;
  } else if (post.cover) post.cover.alt = alt;

  for (const name of ["related_products", "related_posts"]) post[name] = inOrder(before[name], form.getAll(name).map(line).filter(Boolean));
  const [questions, answers] = [form.getAll("faq_q"), form.getAll("faq_a")];
  post.faq = questions.map((q, i) => ({ q: line(q), a: prose(answers[i]) })).filter(({ q, a }) => q || a);
  return { post, slug, uploads };
}

/** The post as it will be saved: under its new address, with its pictures there too. */
export function finalPost({ post, slug = post.slug }) {
  if (slug === post.slug) return structuredClone(post);
  const move = (text) => text.replaceAll(imageFolder(post.slug), imageFolder(slug));
  return { ...structuredClone(post), slug, body: move(post.body), cover: post.cover && { ...post.cover, image: move(post.cover.image) } };
}

/* ---------- Checking it ---------- */

const LABELS = {
  slug: "Page address", title: "Title", seo_title: "Title in search results", description: "Description in search results", summary: "Short answer", body: "Text",
  status: "Status", published: "Published on", updated: "Updated on", cover: "Cover photo", author: "Written by",
  related_products: "Related products", related_posts: "Related posts", faq: "Questions",
};

const isDate = (value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value);
};
const isImage = (target, slug) => target.startsWith(imageFolder(slug)) && /^\/(?:[\w-]+\/)+[\w-]+\.\w+$/.test(target);

/** What is wrong with a piece of Markdown, one sentence each. */
function markdownProblems(text, slug) {
  const found = [];
  const [tag, name, isAddress] = /<(?:\/?([a-z][\w-]*)([:@.+])?|[/!?])/i.exec(text) ?? [];
  if (isAddress) found.push("write a link as [words](https://…), not between < and >");
  else if (name) found.push(`HTML is not allowed, and this has a <${name.toLowerCase()}> tag. Use Markdown, for example **bold**, and put a space after a "less than" sign`);
  else if (tag) found.push(`HTML is not allowed, and this has ${tag}. Put a space after a "less than" sign`);
  const { images, links, addresses } = targets(text);
  for (const image of images) {
    if (!image.target) found.push("write an image as ![what it shows](address)");
    else if (!decodeEntities(image.text).trim()) found.push(`say what the image ${image.target} shows, between the [ ]`);
    else if (!isImage(image.target, slug)) found.push(`the image ${image.target} must be in ${imageFolder(slug)}`);
  }
  for (const { target } of links) if (!LINK_TARGET.test(target)) found.push(`the link to ${target} must start with https:// or, for a page of this site, with /`);
  const whole = links.map(({ target }) => target).filter((target) => LINK_TARGET.test(target));
  for (const address of [...whole, ...addresses]) if (!URL.canParse(address, "https://mobilecart.ph/")) found.push(`${address} is not a working web address`);
  return [...new Set(found)];
}

/**
 * Everything wrong with a post that can be known before the site is built: [{ field, where, what }].
 * `wasPublic`: the post is a draft now, but has been on the site.
 */
export function postProblems(submitted, { posts, data, photos, isNew, wasPublic = false }) {
  const found = [];
  const say = (field, what, where = LABELS[field]) => found.push({ field, where, what });
  const post = finalPost(submitted);
  const { slug } = post;
  const was = isNew ? null : posts.find((other) => other.slug === submitted.post.slug);
  const others = posts.filter((other) => other !== was);

  for (const name of ["title", "description", "summary", "body"]) if (!post[name]) say(name, "must not be empty");
  const sentences = [...SENTENCES.segment(post.summary)].length;
  if (sentences > SUMMARY_MAX) say("summary", `${sentences} sentences, the limit is ${SUMMARY_MAX}`);
  if (!SLUG.test(slug)) say("slug", "use only small letters, numbers and single dashes, for example iphone-buying-guide");
  else if (slug.length > SLUG_MAX) say("slug", `${slug.length} characters, the limit is ${SLUG_MAX}`);
  else if (slug !== was?.slug) {
    if (was?.status === "published") say("slug", "cannot change while the post is published, because links to it would stop working");
    else if (was && wasPublic) say("slug", "cannot change, because the post has been on the site and people may have links to it. Copy its text to a new post instead");
    else if (RESERVED.has(slug) || others.some((other) => other.slug === slug)) say("slug", "already used by another page");
  }

  const title = searchTitle(post);
  if (title.length > TITLE_MAX) say("seo_title", post.seo_title ? `${title.length} characters, the limit is ${TITLE_MAX}` : `the title has ${title.length} characters, so write one here of at most ${TITLE_MAX}`);
  if (post.description.length > DESCRIPTION_MAX) say("description", `${post.description.length} characters, the limit is ${DESCRIPTION_MAX}`);
  if (title && post.status === "published" && [...others.filter((other) => other.status === "published").map(searchTitle), ...data.products.map((product) => product.seo.title)].includes(title)) {
    say(post.seo_title ? "seo_title" : "title", "another page already uses this title");
  }

  if (!Object.hasOwn(STATUSES, post.status)) say("status", "choose draft or published");
  for (const name of ["published", "updated"]) if (post[name] && !isDate(post[name])) say(name, "must be a date like 2027-01-15");
  if (post.status === "published" && !post.published) say("published", "a published post needs a date");
  if (post.status === "published" && JSON.stringify(post).includes("[CLIENT")) say("status", "the post still has a [CLIENT: …] note to fill in, so it can only be saved as a draft");
  if (post.updated && !post.published) say("updated", "leave this empty until the post has a publishing date");
  if (isDate(post.published) && isDate(post.updated) && post.updated < post.published) say("updated", "must not be before the publishing date");

  if (post.author?.type === "person") {
    if (!post.author.name) say("author_name", "must not be empty", "Name of the writer");
    if (post.author.url && !(/^https:\/\/[^\s/]/.test(post.author.url) && URL.canParse(post.author.url))) say("author_url", "must be a whole address, starting with https://", "Web page of the writer");
  } else if (post.author && !(post.author.type === "organization" && post.author.name === "MobileCart PH")) say("author", "choose the store or a person");

  if (submitted.uploads?.cover && !photos.has(submitted.uploads.cover, "blog")) say("cover_image", "the new photo is no longer on the server, choose it again", LABELS.cover);
  if (post.cover) {
    if (!post.cover.alt) say("cover_alt", "must not be empty", "What the cover photo shows");
    if (!submitted.uploads?.cover && !(isImage(post.cover.image, slug) && post.cover.width && post.cover.height)) say("cover_image", "the file of this post names a photo that cannot be used, choose a new one", LABELS.cover);
  }

  for (const what of markdownProblems(post.body, slug)) say("body", what);
  const used = elements(post.body);
  if (["h1", "h4", "h5", "h6"].some((name) => used.has(name))) say("body", "start headings with ## or ###. The title is already the main heading");

  for (const product of post.related_products) if (!data.products.some((other) => other.slug === product)) say("related_products", `there is no product ${product}, untick it`);
  for (const other of post.related_posts) {
    if (other === was?.slug || other === slug) say("related_posts", "a post cannot be related to itself");
    else if (!others.some((existing) => existing.slug === other)) say("related_posts", `there is no post ${other}, untick it`);
  }
  post.faq.forEach(({ q, a }, i) => {
    const where = (part) => `Questions, row ${i + 1}, ${part}`;
    if (!q) say(`faq_q-${i}`, "must not be empty", where("Question"));
    if (!a) say(`faq_a-${i}`, "must not be empty", where("Answer"));
    const wrong = markdownProblems(a, slug);
    for (const what of wrong) say(`faq_a-${i}`, what, where("Answer"));
    if (!wrong.length && (/\[\^[^\]\s]+\]/.test(a) || [...elements(a)].some((name) => name !== "p" && name !== "a"))) say(`faq_a-${i}`, "only plain text and links are possible here: no lists, headings, images, bold or notes", where("Answer"));
  });
  return found;
}

/* ---------- Two people changed the same post ---------- */

const merger = createMerge({
  labels: LABELS,
  together: [[LABELS.cover, ["cover", "photo"]]],
  ignored: ["slug"],
  describe(post, [key]) {
    const value = post[key];
    if (key === "cover") return value ? [post.photo === "new" ? "A new photo" : `Photo ${post.photo?.slice(0, 6) ?? "missing"}`, value.alt] : [];
    if (key === "status") return [STATUSES[value] ?? value];
    if (key === "author") return value ? [value.name, value.role, value.url].filter(Boolean) : ["The store"];
    if (key === "faq") return value.map(({ q, a }) => `${q} ${a}`);
    return Array.isArray(value) ? value : String(value).split("\n").filter((text) => text.trim());
  },
});
/** The post with a waiting upload written in, so that a new photo counts as a change. */
const seen = ({ post, uploads }) => (uploads?.cover ? { ...post, photo: "new" } : post);

/** What saving `mine` would undo of the changes from `was` to `theirs`. */
export const undone = (was, mine, theirs) => merger.undone(was, seen(mine), theirs);

/** `mine` with their changes taken over wherever I changed nothing, and `kept`, the names of the fields where that happened. */
export function merge(was, mine, theirs) {
  const { item: post, kept } = merger.combine(was, seen(mine), theirs, mine.post);
  // The address of a post that is on the site by now stays.
  const slug = theirs.status === "published" ? theirs.slug : mine.slug;
  return { post, slug, uploads: { ...mine.uploads }, kept };
}
