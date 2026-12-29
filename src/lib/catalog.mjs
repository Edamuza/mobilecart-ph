import { existsSync } from "node:fs";
import { join } from "node:path";
import config from "../../tools/site-build/config.json" with { type: "json" };
import { Images } from "../../tools/site-build/lib/images.mjs";
import { allImages, mainImage, productPath } from "../../tools/site-build/lib/product-model.mjs";

export { config };
export const images = new Images("public");
export const srcset = (image) => `/${image.smallPath} ${image.smallWidth}w, /${image.path} ${image.width}w`;

// Structural validation runs first. These checks need the other records or files on disk.
export function checkCatalog(data, report) {
  const pages = new Set(config.listing_pages.map(({ path }) => path));
  const files = new Images("public");
  function photo(kind, base) {
    if (!base) return;
    try {
      files.get(kind, base);
    } catch (error) {
      report(error.message);
    }
  }

  for (const product of data.products) {
    const { slug, colours, default_colour, listings } = product;
    const path = productPath(slug);
    const problem = (message) => report(`${path}: ${message}`);
    if (pages.has(path) || config.review_pages.includes(slug)) problem("duplicate or reserved slug");
    pages.add(path);
    const names = new Set(colours.map(({ name }) => name));
    if (names.size !== colours.length) problem("duplicate colour");
    if (names.size ? !names.has(default_colour) : default_colour !== null) problem("invalid default_colour");
    for (const { colour } of product.gallery ?? []) {
      if (colour && !colours.some((c) => c.name === colour && c.image)) problem(`no photo for ${colour}`);
    }
    for (const { icon } of product.features) {
      if (!existsSync(join("public/assets/images/icons", icon + ".svg"))) problem(`missing icon ${icon}`);
    }
    if (new Set(listings.map(({ listing }) => listing)).size !== listings.length) problem("duplicate listing");
    for (const entry of listings) {
      if (!entry.image && !mainImage(product)) problem(`no photo for listing ${entry.listing}`);
      photo("product", entry.image);
      photo("product", entry.hover_image);
    }
    for (const base of allImages(product)) photo("product", base);
    photo("product", product.seo.share_image?.image);
    photo("box", product.box.image);
  }
  for (const tile of data.extra_tiles) {
    if (!pages.has(tile.href)) report(`extra tile "${tile.name}" links to missing page ${tile.href}`);
    photo("product", tile.image);
    photo("product", tile.hover_image);
  }
}
