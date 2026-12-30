/* Reads and changes data/products.json. The pages are Astro's job; see
   tools/site-build/README.md for the format. */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { allImages } from "../../tools/site-build/lib/product-model.mjs";
import { listingTiles } from "../../tools/site-build/lib/listing-page.mjs";
import { HttpError } from "./http.js";
import { photoFiles } from "./photos.js";
import { releasePage } from "./reviews.js";
import { SLUG } from "./site.js";

const FILE = "data/products.json";

export const LISTINGS = {
  "products-iphone": "Shop page, iPhone shelf",
  "products-mac": "Shop page, Mac shelf",
  "products-ipad": "Shop page, iPad shelf",
  "products-accessories": "Shop page, Accessories shelf",
  iphone: "iPhone page",
  mac: "Mac page",
  ipad: "iPad page",
  accessories: "Accessories page",
};
export const CATEGORIES = { iphone: "iPhone", mac: "Mac", ipad: "iPad", accessories: "Accessories and wearables", other: "Other" };
export const STATUSES = { in_stock: "In stock", pre_order: "Pre-order", coming_soon: "Coming soon", out_of_stock: "Out of stock" };

export const readCatalogue = (repoDir) => JSON.parse(readFileSync(path.join(repoDir, FILE), "utf8"));
export const readSchema = (repoDir) => JSON.parse(readFileSync(path.join(repoDir, "data/schema/product.schema.json"), "utf8"));
export const readIcons = (repoDir) => readdirSync(path.join(repoDir, "public/assets/images/icons")).filter((name) => name.endsWith(".svg")).map((name) => name.slice(0, -4));
const write = (repoDir, data) => writeFileSync(path.join(repoDir, FILE), `${JSON.stringify(data, null, 2)}\n`);

/** Changes whenever the thing does, to notice that someone else edited it meanwhile. */
export const versionOf = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

function find(data, slug) {
  const product = data.products.find((p) => p.slug === slug);
  if (!product) throw new HttpError(404, "That product no longer exists.");
  return product;
}

/* ---------- Photos ---------- */

/** Every product photo name used by a product, and separately its box photo. */
const productBases = (p) => [...allImages(p), p.seo.share_image?.image, ...p.listings.flatMap((l) => [l.image, l.hover_image])].filter(Boolean);
const colourSlug = (name) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "photo";

/** Gives new photos their final names and copies them in. A replaced photo keeps its name unless something else uses it too. */
function placePhotos(repoDir, data, product, uploads, photos) {
  const slots = Object.entries(uploads).map(([place, id]) => {
    const [list, index] = place.split(".");
    return { list, id, kind: list === "box" ? "box" : "product", holder: list === "box" ? product.box : product[list][index] };
  });
  const uploading = new Set(slots.map((slot) => slot.holder));
  const others = data.products.filter((p) => p.slug !== product.slug);
  const taken = {
    product: new Set([
      ...others.flatMap(productBases), ...data.extra_tiles.flatMap((t) => [t.image, t.hover_image]),
      ...product.colours.filter((c) => !uploading.has(c)).map((c) => c.image),
    ]),
    box: new Set(others.map((p) => p.box.image)),
  };
  for (const { list, id, kind, holder } of slots) {
    const free = (base) => !taken[kind].has(base) && !existsSync(path.join(repoDir, photoFiles(kind, base)[0]));
    let base = holder.image;
    if (!base || taken[kind].has(base)) {
      const isMain = list === "box" || (list === "colours" && holder.name === product.default_colour) || (list === "gallery" && !product.colours.length && holder === product.gallery[0]);
      const stem = list === "colours" ? `${product.slug}-color-${colourSlug(holder.name)}` : product.slug;
      base = isMain && free(product.slug) ? product.slug : list === "colours" && free(stem) ? stem : null;
      for (let n = 2; !base; n++) if (free(`${stem}-${n}`)) base = `${stem}-${n}`;
    }
    photos.place(id, kind, repoDir, base);
    taken[kind].add(base);
    holder.image = base;
  }
}

/** Deletes the photos `before` used that no page shows any more. Runs once the site is built in dist/. */
function tidyPhotos(repoDir, before) {
  const used = productBases(before).map((base) => photoFiles("product", base));
  if (before.box.image) used.push(photoFiles("box", before.box.image));
  const dist = path.join(repoDir, "dist");
  const site = readdirSync(dist, { recursive: true }).filter((file) => /\.(html|css|js)$/.test(file)).map((file) => readFileSync(path.join(dist, file), "utf8")).join("\n");
  for (const files of used) {
    if (files.some((file) => site.includes(path.relative("public", file)))) continue;
    // Also from dist/, so that the site check looks at the site as it will be.
    for (const file of files) for (const copy of [file, path.join("dist", path.relative("public", file))]) rmSync(path.join(repoDir, copy), { force: true });
  }
}

/* ---------- Changes; each returns what to do once the site is built ---------- */

/** True when src/pages has a page of its own at this address, which would hide a product's. */
const hasOwnPage = (repoDir, slug) => ["", ".astro", ".html", ".md"].some((ending) => existsSync(path.join(repoDir, "src/pages/products", slug + ending)));

const firstOrder = (data, listing) => Math.min(20, ...listingTiles(listing, data).map((tile) => tile.order)) - 10;

function setListings(data, product, wanted) {
  const kept = product.listings.filter((entry) => wanted.includes(entry.listing));
  const added = wanted.filter((listing) => Object.hasOwn(LISTINGS, listing) && !kept.some((entry) => entry.listing === listing));
  product.listings = [...kept, ...added.map((listing) => ({ listing, order: firstOrder(data, listing) }))];
}

export function createProduct(repoDir, { product, uploads, listings }, { photos, today }) {
  const data = readCatalogue(repoDir);
  if (data.products.some((p) => p.slug === product.slug) || hasOwnPage(repoDir, product.slug)) {
    throw new HttpError(409, "Another page already uses that address. Choose a different one.");
  }
  const created = { ...structuredClone(product), lastmod: today };
  setListings(data, created, listings);
  placePhotos(repoDir, data, created, uploads, photos);
  data.products.push(created);
  write(repoDir, data);
}

export function editProduct(repoDir, slug, { product, uploads, listings }, { photos, today, version }) {
  const data = readCatalogue(repoDir);
  const before = find(data, slug);
  if (versionOf(before) !== version) {
    throw new HttpError(409, "Someone else changed this product after you opened it, so nothing was saved. Open your changes again to compare them with theirs.");
  }
  const after = { ...structuredClone(product), listings: before.listings, lastmod: before.lastmod };
  setListings(data, after, listings);
  if (!Object.keys(uploads).length && isDeepStrictEqual(after, before)) return null;
  after.lastmod = today;
  placePhotos(repoDir, data, after, uploads, photos);
  data.products[data.products.indexOf(before)] = after;
  write(repoDir, data);
  return () => tidyPhotos(repoDir, before);
}

/** Takes a product off every listing, or puts it back where `placements` says. Its own page stays. */
export function placeProduct(repoDir, slug, placements, today) {
  const data = readCatalogue(repoDir);
  Object.assign(find(data, slug), { listings: placements, lastmod: today });
  write(repoDir, data);
}

/** Names of the listing tiles without a page of their own that open this product's page. */
export const tilesLinkingTo = (data, slug) =>
  data.extra_tiles.filter((tile) => tile.href === `products/${slug}/`).map((tile) => `"${tile.name}" (${LISTINGS[tile.listing]})`);

export function deleteProduct(repoDir, slug) {
  const data = readCatalogue(repoDir);
  const before = find(data, slug);
  const tiles = tilesLinkingTo(data, slug);
  if (tiles.length) throw new HttpError(409, `Not deleted: these shop tiles open this product's page. ${tiles.join(", ")}. Ask your developer to change them first.`);
  data.products.splice(data.products.indexOf(before), 1);
  write(repoDir, data);
  releasePage(repoDir, slug);
  return () => tidyPhotos(repoDir, before);
}

/* ---------- Order of the tiles on a listing ---------- */

export function readListing(data, listing) {
  const tiles = listingTiles(listing, data).map((tile) => ({
    key: tile.slug ?? `tile:${data.extra_tiles.findIndex((t) => t.listing === listing && t.name === tile.name && t.order === tile.order)}`,
    name: tile.name, image: tile.image, slug: tile.slug,
  }));
  return { tiles, version: versionOf(tiles) };
}

export function orderListing(repoDir, listing, { keys, version }) {
  const data = readCatalogue(repoDir);
  const { tiles, version: current } = readListing(data, listing);
  if (current !== version) throw new HttpError(409, "The tiles changed after you opened this page, so nothing was saved. Reload the page and try again.");
  if (keys.length !== tiles.length || new Set(keys).size !== keys.length || !tiles.every((tile) => keys.includes(tile.key))) {
    throw new HttpError(400, "The list of tiles was incomplete. Reload the page and try again.");
  }
  if (keys.every((key, i) => key === tiles[i].key)) return;
  keys.forEach((key, i) => {
    const entry = SLUG.test(key) && data.products.find((p) => p.slug === key)?.listings.find((l) => l.listing === listing);
    (entry || data.extra_tiles[Number(key.slice("tile:".length))]).order = (i + 1) * 10;
  });
  write(repoDir, data);
}
