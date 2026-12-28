// Keeps the generated parts of the hand-written listing pages up to date: the
// tiles between the site-build markers, and the ItemList structured data.
import { config } from "./data.mjs";
import { DataError } from "./errors.mjs";
import { jsonLine } from "./html.mjs";
import { replaceBlock } from "./markers.mjs";
import { productPath, tileDefaults } from "./product-model.mjs";
import * as fragments from "../templates/fragments.mjs";

const ITEM_LIST = /^( *)(\{"@type": "ItemList".*\})(,?)$/m;

/** The tiles of one listing in display order; `slug` is set on a product's own tile. */
export function listingTiles(listing, { products, extra_tiles: extraTiles }) {
  const own = products.flatMap((product) =>
    product.listings.filter((entry) => entry.listing === listing)
      .map((entry) => ({ ...tileDefaults(product), ...entry, href: productPath(product.slug), slug: product.slug })));
  return [...own, ...extraTiles.filter((tile) => tile.listing === listing)].sort((a, b) => a.order - b.order);
}

export function renderListingPage(page, html, data, images) {
  const root = "../".repeat(page.path.split("/").length - 1);
  const file = `${page.path}index.html`;
  const listed = new Map();

  page.listings.forEach((listing, listingIndex) => {
    const tiles = listingTiles(listing, data);
    for (const tile of tiles) if (tile.slug && !listed.has(tile.slug)) listed.set(tile.slug, tile.name);
    const rendered = tiles.map((tile, index) => fragments.tile({
      href: tile.href,
      name: tile.name,
      alt: tile.alt,
      image: images.get("product", tile.image),
      hoverImage: tile.hover_image ? images.get("product", tile.hover_image) : null,
      eager: Boolean(page.eager_first_tile) && listingIndex === 0 && index === 0,
      gapBefore: tile.gap_before,
    }, page.layout, root)).join("");
    html = replaceBlock(html, "tiles", listing, rendered, file);
  });

  if (!ITEM_LIST.test(html)) throw new DataError([`${file}: its ItemList structured data is missing`]);
  return html.replace(ITEM_LIST, (_, indent, json, comma) => {
    const items = [...listed].map(([slug, name], index) => ({ "@type": "ListItem", position: index + 1, name, url: `${config.origin}/${productPath(slug)}` }));
    return `${indent}${jsonLine({ ...JSON.parse(json), numberOfItems: items.length, itemListElement: items })}${comma}`;
  });
}
