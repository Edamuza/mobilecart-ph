// Which tiles a listing shows, and in what order.
import { productPath, tileDefaults } from "./product-model.mjs";

/** The tiles of one listing in display order; `slug` is set on a product's own tile. */
export function listingTiles(listing, { products, extra_tiles: extraTiles }) {
  const own = products.flatMap((product) =>
    product.listings.filter((entry) => entry.listing === listing)
      .map((entry) => ({ ...tileDefaults(product), ...entry, href: productPath(product.slug), slug: product.slug })));
  return [...own, ...extraTiles.filter((tile) => tile.listing === listing)].sort((a, b) => a.order - b.order);
}
