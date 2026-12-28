/* Turns the product form into a product and says what is wrong with it. The
   rules themselves live in data/schema/product.schema.json and in the
   generator, whose own validator is used here so the two cannot disagree. */
import { decodeEntities, inlineHtmlProblem } from "../../tools/site-build/lib/html.mjs";
import { mainImage } from "../../tools/site-build/lib/product-model.mjs";
import { schemaProblems } from "../../tools/site-build/lib/schema.mjs";
import { LISTING_PAGES, REVIEW_PAGES } from "./site.js";

export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 160;
const RESERVED = new Set(["new", "order", ...LISTING_PAGES, ...REVIEW_PAGES.keys()]);

/* ---------- Inline HTML fields, shown without entities ---------- */

/** "256GB &middot; 8GB" is shown as "256GB · 8GB", and in a text box <br /> is a new line. */
export function toField(html, multiline = false) {
  const text = html.replace(/&(?!lt;|gt;)#?\w+;/g, decodeEntities);
  return multiline ? text.replaceAll("<br />", "\n") : text;
}

/** The way back. Text that was not changed keeps its original spelling, so a save only touches what was edited. */
function fromField(text, originals) {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (originals.has(clean)) return originals.get(clean);
  return clean
    .replace(/&(?!#?\w+;)/g, "&amp;")
    .replace(/<br\s*\/?>/gi, "<br />")
    .replace(/[ \t]*\n+[ \t]*/g, "<br />")
    .replace(/<(?![a-z/])/gi, "&lt;"); // "<b" and "</" are left for the validator to judge
}

function originalSpellings(value, found = new Map()) {
  if (typeof value === "string") {
    if (/[&<]/.test(value) && inlineHtmlProblem(value) === null) for (const multiline of [false, true]) found.set(toField(value, multiline), value);
  } else if (value && typeof value === "object") Object.values(value).forEach((item) => originalSpellings(item, found));
  return found;
}

/* ---------- Reading the form ---------- */

export const EMPTY_PRODUCT = {
  slug: "", name: "", brand: "Apple", category: "iphone", status: "in_stock",
  stock_note: "Brand new, sealed, with 1 year Apple warranty", lastmod: "", badges: [], colours: [], default_colour: null,
  capacities: [], features: [], description: "", box: { image: null, items: [], note: "Power adapter is not included." },
  specs: [], seo: { title: "", description: "" }, listings: [],
};

/**
 * Reads the form over `before`, so every field the form does not show stays as it was.
 * `uploads` maps a photo's place ("colours.0", "gallery.1", "box") to a new photo waiting on the server.
 */
export function readProductForm(form, before) {
  const originals = originalSpellings(before);
  const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const markup = (value) => fromField(String(value ?? ""), originals);
  const field = (name) => text(form.get(name));
  const lines = (name, read) => String(form.get(name) ?? "").split(/\r?\n/).map(read).filter(Boolean);
  const rows = (prefix, keys) => {
    const columns = keys.map((key) => form.getAll(`${prefix}_${key}`));
    return columns[0].map((_, i) => Object.fromEntries(keys.map((key, k) => [key, columns[k][i] ?? ""])));
  };
  const optional = (target, key, value) => { if (value) target[key] = value; else delete target[key]; };
  const uploads = {};

  const product = structuredClone(before);
  if (!product.slug) product.slug = field("slug");
  for (const key of ["name", "brand", "category", "status"]) product[key] = field(key);
  product.stock_note = markup(form.get("stock_note"));
  product.badges = lines("badges", text);

  const renamed = new Map();
  const colours = rows("colour", ["name", "hex", "image", "upload", "was"]).filter((row) => text(row.name) || row.image || row.upload);
  product.colours = colours.map((row, i) => {
    if (row.was) renamed.set(row.was, text(row.name));
    if (row.upload) uploads[`colours.${i}`] = row.upload;
    return { name: text(row.name), hex: row.hex.toLowerCase(), image: row.image || null };
  });
  const names = product.colours.map((colour) => colour.name);
  const wanted = field("default_colour");
  product.default_colour = names.includes(wanted) ? wanted : names.includes(renamed.get(wanted)) ? renamed.get(wanted) : names[0] ?? null;

  const gallery = rows("gallery", ["colour", "image", "upload", "alt"])
    .map((row) => ({ ...row, colour: renamed.get(row.colour) ?? row.colour }))
    .filter((row) => (row.colour ? names.includes(row.colour) : row.image || row.upload));
  if (gallery.length) {
    product.gallery = gallery.map((row, i) => {
      if (row.colour) return { colour: row.colour };
      if (row.upload) uploads[`gallery.${i}`] = row.upload;
      return { image: row.image || null, alt: text(row.alt) || product.name };
    });
  } else delete product.gallery;

  optional(product, "capacity_label", field("capacity_label"));
  product.capacities = lines("capacities", markup);
  product.features = rows("feature", ["icon", "title", "text"]).filter((r) => r.title.trim() || r.text.trim())
    .map((r) => ({ icon: r.icon, title: markup(r.title), text: markup(r.text) }));
  optional(product, "heading", markup(form.get("heading")));
  product.description = markup(form.get("description"));
  if (form.get("box_upload")) uploads.box = form.get("box_upload");
  product.box = { image: form.get("box_image") || null, items: lines("box_items", markup), note: markup(form.get("box_note")) || null };
  product.specs = rows("spec", ["term", "detail"]).filter((r) => r.term.trim() || r.detail.trim()).map((r) => ({ term: markup(r.term), detail: markup(r.detail) }));
  if (form.get("own_faq") === "yes") {
    product.faq = rows("faq", ["q", "a", "in_schema"]).filter((r) => r.q.trim() || r.a.trim())
      .map((r) => ({ q: markup(r.q), a: markup(r.a), ...(r.in_schema === "no" ? { in_schema: false } : {}) }));
  } else delete product.faq;
  product.seo = { ...product.seo, title: field("seo_title"), description: field("seo_description") };

  return { product, uploads, listings: form.getAll("listing") };
}

/* ---------- Checking it ---------- */

export const LABELS = {
  slug: "Page address", name: "Name", brand: "Brand", category: "Category", status: "Availability", stock_note: "Line under availability", badges: "Badges",
  colours: "Colours", hex: "Colour code", image: "Photo", default_colour: "First colour shown", capacities: "Options", capacity_label: "Heading over the options",
  gallery: "Gallery", alt: "Photo description", features: "Feature bar", icon: "Icon", title: "Title", text: "Text", heading: "Large heading", description: "Description",
  box: "In the box", items: "Items", note: "Note", specs: "Specifications", term: "Name", detail: "Detail", faq: "Questions", q: "Question", a: "Answer", seo: "Search result",
  delivery: "Delivery text", breadcrumb_label: "Breadcrumb", reviews: "Reviews section",
};

const ROWS = { colours: "colour", gallery: "gallery", features: "feature", specs: "spec", faq: "faq" };
/** "specs[2].detail" -> "spec_detail-2", the field of the form it was typed in. */
function fieldOf(path) {
  const [, list, index, key] = /^(\w+)(?:\[(\d+)\])?(?:\.(\w+))?/.exec(path);
  if (Object.hasOwn(ROWS, list)) return index === undefined ? ROWS[list] : `${ROWS[list]}_${key ?? "image"}-${index}`;
  return key ? `${list}_${key}` : list;
}

/** "specs[2].detail: must not be empty" -> { field: "spec_detail-2", where: "Specifications, row 3, Detail", what: "must not be empty" } */
function readable(problem) {
  const at = problem.indexOf(": ");
  const path = problem.slice(0, at);
  const where = path.split(/[.[\]]+/).filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? `row ${Number(part) + 1}` : LABELS[part] ?? part)).join(", ");
  let what = problem.slice(at + 2);
  if (what.includes("does not match")) {
    what = path.endsWith("hex") ? "must be a colour code like #1d1d1f"
      : path === "slug" ? "use only small letters, numbers and single dashes, for example iphone-19" : "must be on one line";
  }
  if (what.startsWith("needs at least")) what = "add at least one";
  if (path.endsWith("image") && what.endsWith("not null")) what = "choose a photo";
  return { field: fieldOf(path), where, what };
}

/** Everything wrong with a submitted product that can be known before the pages are built: [{ field, where, what }]. */
export function productProblems({ product, uploads, listings }, { data, schema, isNew, photos }) {
  const found = [];
  const say = (field, where, what) => found.push({ field, where, what });
  const candidate = structuredClone(product);
  // A new photo has no name yet; any valid name stands in for it.
  for (const [place, id] of Object.entries(uploads)) {
    const [list, index] = place.split(".");
    if (!photos.has(id, place === "box" ? "box" : "product")) say(index === undefined ? "box_image" : `${ROWS[list]}_image-${index}`, "Photo", "the new photo is no longer on the server, choose it again");
    (index === undefined ? candidate.box : candidate[list][index]).image = "new-photo";
  }
  candidate.lastmod = "2000-01-01";
  found.push(...schemaProblems(candidate, { $ref: "#/$defs/product" }, schema).map(readable));

  const others = data.products.filter((other) => other.slug !== product.slug);
  if (isNew && (RESERVED.has(product.slug) || others.length !== data.products.length)) say("slug", "Page address", "already used by another page");
  const names = product.colours.map((colour) => colour.name.toLowerCase());
  names.forEach((name, i) => { if (names.indexOf(name) < i) say(`colour_name-${i}`, `Colours, row ${i + 1}, Name`, "two colours have the same name"); });
  for (const { colour } of candidate.gallery ?? []) {
    const i = candidate.colours.findIndex((c) => c.name === colour);
    if (colour && !candidate.colours[i]?.image) say(`colour_image-${i}`, `Colours, ${colour}`, "has no photo, but the gallery shows it");
  }
  if (listings.length && !mainImage(candidate)) {
    const first = product.colours.findIndex((colour) => colour.name === product.default_colour);
    say(first < 0 ? "colour" : `colour_image-${first}`, "Photo", "add one before the product can appear on the shop pages");
  }
  const { title, description } = product.seo;
  if (title.length > TITLE_MAX) say("seo_title", "Search result, Title", `${title.length} characters, the limit is ${TITLE_MAX}`);
  if (description.length > DESCRIPTION_MAX) say("seo_description", "Search result, Description", `${description.length} characters, the limit is ${DESCRIPTION_MAX}`);
  if (others.some((other) => other.seo.title === title)) say("seo_title", "Search result, Title", "another product already uses this title");
  return found;
}
