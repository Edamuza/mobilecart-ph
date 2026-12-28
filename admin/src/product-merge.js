/* Two people changed the same product. Fields only one of them touched are
   combined; for the rest, the second person has to choose. */
import { isDeepStrictEqual } from "node:util";
import { LABELS, toField } from "./product-form.js";
import { CATEGORIES, STATUSES } from "./products.js";

// Fields that only make sense together count as one.
const TOGETHER = [
  ["Colours and photos", ["colours", "default_colour", "gallery"]],
  ["Options", ["capacities", "capacity_label"]],
];
const IGNORED = new Set(["slug", "lastmod", "listings"]);

const pick = (product, keys) => keys.map((key) => product[key]);
function groups(...products) {
  const rest = new Set(products.flatMap(Object.keys));
  for (const key of [...IGNORED, ...TOGETHER.flatMap(([, keys]) => keys)]) rest.delete(key);
  return [...TOGETHER, ...[...rest].map((key) => [LABELS[key] ?? key, [key]])];
}

/** The product with waiting uploads written in, so that a new photo counts as a change. */
function withUploads({ product, uploads = {} }) {
  const seen = structuredClone(product);
  for (const place of Object.keys(uploads)) {
    const [list, index] = place.split(".");
    (index === undefined ? seen.box : seen[list][index]).image = "new photo";
  }
  return seen;
}

/** A field in words, one line per item. */
function lines(value) {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.map((item) => (item && typeof item === "object" ? Object.values(item).flatMap(lines).join(", ") : lines(item).join(", ")));
  if (typeof value === "object") return Object.values(value).flatMap(lines);
  return [toField(String(value))];
}
function describe(product, keys) {
  if (keys[0] === "status") return [STATUSES[product.status]];
  if (keys[0] === "category") return [CATEGORIES[product.category]];
  return pick(product, keys).flatMap(lines);
}

/**
 * What saving `mine` would undo: fields that changed from `was` to `theirs` and that `mine` has differently.
 * Returns [{ label, theirs, mine }], the last two with only the lines that differ.
 */
export function undone(was, mine, theirs) {
  const wanted = withUploads(mine);
  return groups(was, wanted, theirs)
    .filter(([, keys]) => !isDeepStrictEqual(pick(was, keys), pick(theirs, keys)) && !isDeepStrictEqual(pick(wanted, keys), pick(theirs, keys)))
    .map(([label, keys]) => {
      const [a, b] = [describe(theirs, keys), describe(wanted, keys)];
      const only = (list, other) => list.filter((line) => !other.includes(line));
      const sameLines = !only(a, b).length && !only(b, a).length;
      return sameLines ? { label, theirs: a, mine: b } : { label, theirs: only(a, b), mine: only(b, a) };
    });
}

/**
 * `mine` was made from `was`, but the site now has `theirs`. Returns `mine` with their changes taken over
 * wherever I changed nothing, and `kept`, the names of the fields where that happened.
 */
export function merge(was, mine, theirs) {
  const wanted = withUploads(mine);
  const product = structuredClone(theirs);
  const uploads = { ...mine.uploads };
  const kept = [];
  for (const [label, keys] of groups(was, wanted, theirs)) {
    if (isDeepStrictEqual(pick(wanted, keys), pick(was, keys))) {
      if (!isDeepStrictEqual(pick(theirs, keys), pick(was, keys))) kept.push(label);
      continue;
    }
    for (const key of keys) {
      if (mine.product[key] === undefined) delete product[key];
      else product[key] = structuredClone(mine.product[key]);
    }
  }
  // Each listing is a tick of its own: mine count where I changed them.
  const names = (p) => p.listings.map((entry) => entry.listing);
  const before = names(was);
  const now = names(theirs);
  const listings = [...new Set([...now, ...mine.listings])].filter((name) => (mine.listings.includes(name) === before.includes(name) ? now : mine.listings).includes(name));
  if (!isDeepStrictEqual(was.listings, theirs.listings)) kept.push("Where it is listed");
  return { product, uploads, listings, kept };
}
