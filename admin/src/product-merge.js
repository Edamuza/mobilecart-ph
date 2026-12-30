/* What happens when two people changed the same product; see merge.js. */
import { isDeepStrictEqual } from "node:util";
import { createMerge, lines } from "./merge.js";
import { LABELS, toField } from "./product-form.js";
import { CATEGORIES, STATUSES } from "./products.js";

const products = createMerge({
  labels: LABELS,
  together: [
    ["Colours and photos", ["colours", "default_colour", "gallery"]],
    ["Options", ["capacities", "capacity_label"]],
  ],
  ignored: ["slug", "lastmod", "listings"],
  describe(product, keys) {
    if (keys[0] === "status") return [STATUSES[product.status]];
    if (keys[0] === "category") return [CATEGORIES[product.category]];
    return keys.flatMap((key) => lines(product[key], toField));
  },
});

/** The product with waiting uploads written in, so that a new photo counts as a change. */
function withUploads({ product, uploads = {} }) {
  const seen = structuredClone(product);
  for (const place of Object.keys(uploads)) {
    const [list, index] = place.split(".");
    (index === undefined ? seen.box : seen[list][index]).image = "new photo";
  }
  return seen;
}

/** What saving `mine` would undo of the changes from `was` to `theirs`. */
export const undone = (was, mine, theirs) => products.undone(was, withUploads(mine), theirs);

/** `mine` with their changes taken over wherever I changed nothing, and `kept`, the names of the fields where that happened. */
export function merge(was, mine, theirs) {
  const { item: product, kept } = products.combine(was, withUploads(mine), theirs, mine.product);
  const uploads = { ...mine.uploads };
  // Each listing is a tick of its own: mine count where I changed them.
  const names = (p) => p.listings.map((entry) => entry.listing);
  const before = names(was);
  const now = names(theirs);
  const listings = [...new Set([...now, ...mine.listings])].filter((name) => (mine.listings.includes(name) === before.includes(name) ? now : mine.listings).includes(name));
  if (!isDeepStrictEqual(was.listings, theirs.listings)) kept.push("Where it is listed");
  return { product, uploads, listings, kept };
}
