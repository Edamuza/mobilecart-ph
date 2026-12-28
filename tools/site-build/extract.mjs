#!/usr/bin/env node
// One-off migration: reads the hand-written product and listing pages into
// data/products.json and puts the tile markers into the listing pages. After
// that the data is the source and this script is only needed to start over.
//
//   node tools/site-build/extract.mjs [--from <site folder>] [--force]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { dirname, join, resolve } from "node:path";
import { config, TOOL_DIR } from "./lib/data.mjs";
import { decodeEntities } from "./lib/html.mjs";
import { markers } from "./lib/markers.mjs";
import { defaultCapacityLabel, galleryPictures, productPath, tileDefaults } from "./lib/product-model.mjs";

const REPO = resolve(TOOL_DIR, "../..");
const DATA_FILE = join(REPO, "data/products.json");
const { from, force } = parseArgs({ options: { from: { type: "string", default: REPO }, force: { type: "boolean" } } }).values;
if (existsSync(DATA_FILE) && !force) {
  console.error("data/products.json exists and is the source now. --force overwrites it with what the pages say.");
  process.exit(2);
}

const readPage = (path) => readFileSync(join(from, path, "index.html"), "utf8");

/** The first group of `pattern` in `html`, or null. */
const find = (html, pattern) => pattern.exec(html)?.[1] ?? null;
function need(html, pattern) {
  const found = find(html, pattern);
  if (found === null) throw new Error(`no match for ${pattern}`);
  return found;
}
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => match.slice(1));
const between = (html, start, end) => {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`no ${start} … ${end}`);
  return html.slice(from + start.length, to);
};
const baseName = (path) => path.split("/").at(-1).replace(/\.webp$/, "");

const lastmods = new Map(all(readFileSync(join(from, "sitemap.xml"), "utf8"), /<loc>https:\/\/[^/]+\/([^<]*)<\/loc><lastmod>([^<]*)</g));

function extractProduct(slug) {
  const html = readPage(productPath(slug));
  const graph = JSON.parse(between(html, '<script type="application/ld+json">', "</script>"))["@graph"];
  const node = (type) => graph.find((item) => item["@type"] === type);
  const crumbHref = need(html, /<nav class="breadcrumbs".*?<\/a>.*?href="\.\.\/\.\.\/([^"]*)"/);
  const crumbLabel = node("BreadcrumbList").itemListElement[1].name;
  const category = Object.keys(config.categories).find((key) => config.categories[key].path === crumbHref);
  const statusLabel = need(html, /stock__state">([^<]*)</);
  const colours = all(html, /<button class="swatch"[^>]*--swatch:([^"]*)" aria-pressed="(\w+)" data-colour="([^"]*)"(?: data-image="([^"]*)")?/g);
  const boxImage = need(html, /combined__art.*? src="([^"]*)"/);
  const accordions = all(html, /<div class="accordion__body">\n(.*?)\n {8}<\/div>/gs).map(([body]) => body);
  const questionsInSchema = node("FAQPage").mainEntity.map((question) => question.name);

  const product = {
    slug,
    name: decodeEntities(need(html, /id="product-name">(.*?)<\/h1>/)),
    brand: node("Product").brand.name,
    category,
    ...(crumbLabel !== config.categories[category].label && { breadcrumb_label: crumbLabel }),
    status: Object.keys(config.statuses).find((key) => config.statuses[key] === statusLabel),
    stock_note: need(html, /stock__note">(.*?)<\/p>/),
    lastmod: lastmods.get(productPath(slug)),
    badges: all(html, /<span class="chip">(.*?)<\/span>/g).map(([label]) => decodeEntities(label)),
    colours: colours.map(([hex, , name, image]) => ({ name: decodeEntities(name), hex, image: image ? baseName(image) : null })),
    default_colour: colours.filter(([, pressed]) => pressed === "true").map(([, , name]) => decodeEntities(name))[0] ?? null,
    capacity_label: decodeEntities(all(html, /option__label">([^<]*)<\/legend>/g)[0][0]),
    capacities: all(html, /<button class="capacity"[^>]*><span>(.*?)<\/span>/g).map(([label]) => label),
    gallery: all(html, /<button class="pdp-thumb"[^>]*data-full="([^"]*)"[^>]*aria-label="View ([^"]*)">.*? alt="([^"]*)"/g)
      .map(([image, label, alt]) => (/^image \d+$/.test(label) ? { image: baseName(image), alt: decodeEntities(alt) } : { colour: decodeEntities(label) })),
    features: all(html, /<li class="feature"[^>]*><img src="[^"]*\/([^/"]*)\.svg"[^>]*><div><b>(.*?)<\/b><small>(.*?)<\/small>/g).map(([icon, title, text]) => ({ icon, title, text })),
    heading: need(html, /feature-dark__title" data-reveal-text>(.*?)<\/h2>/),
    description: need(html, /<p class="body-copy"[^>]*>(.*?)<\/p>/),
    box: {
      image: boxImage.endsWith(".webp") ? baseName(boxImage) : null,
      items: all(between(html, "in the box</h2>", "</ul>"), /<li data-reveal>(.*?)<\/li>/g).map(([item]) => item),
      note: find(html, /<\/ul>\n {10}<p data-reveal>(.*?)<\/p>/),
    },
    specs: all(accordions[0], /<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g).map(([term, detail]) => ({ term, detail })),
    delivery: all(accordions[1], /<p>(.*?)<\/p>/g).map(([paragraph]) => paragraph),
    faq: all(accordions[2], /<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/g).map(([q, a]) => ({ q, a, ...(!questionsInSchema.includes(decodeEntities(q)) && { in_schema: false }) })),
    seo: {
      title: decodeEntities(need(html, /<title>(.*?)<\/title>/)),
      description: decodeEntities(need(html, /<meta name="description" content="([^"]*)"/)),
    },
    listings: [],
  };

  // Leave out what the generator fills in by itself.
  if (product.capacity_label === defaultCapacityLabel(product)) delete product.capacity_label;
  if (decodeEntities(product.heading) === product.name) delete product.heading;
  const { gallery, ...withoutGallery } = product;
  if (isDeepStrictEqual(galleryPictures(product), galleryPictures(withoutGallery)) || !gallery.length) delete product.gallery;
  return product;
}

/** The HTML between the start and end of each listing's tile container, in page order. */
const TILE_LISTS = { shelf: /(<div class="shelf__rail" data-rail>\n)(.*?)( {8}<\/div>\n {8}<div class="shelf__nav">)/gs, grid: /(<ul class="product-grid__list"[^>]*>\n)(.*?)( {6}<\/ul>)/gs };

function extractTiles(html, listing) {
  return all(html, /( {10}\n)? {10}<(?:div|li data-reveal)>\n *<a class="tile" href="([^"]*)">\n *<div class="tile__media">(.*?)<\/div>\n *<p class="tile__name">(.*?)<\/p>/g)
    .map(([gap, href, media, name], index) => {
      const hover = find(media, / data-src="([^"]*)"/);
      return {
        listing,
        order: (index + 1) * 10,
        href: href.replace(/^(\.\.\/)+/, ""),
        name: decodeEntities(name),
        image: baseName(need(media, / src="([^"]*)"/)),
        alt: decodeEntities(need(media, / alt="([^"]*)"/)),
        ...(hover && { hover_image: baseName(hover) }),
        ...(gap && { gap_before: true }),
      };
    });
}

/** The reviews on the pages, in the shape of data/reviews.json. */
function extractReviews(html) {
  const section = between(html, 'id="reviews"', "</section>");
  const [rating, count, month] = /Rated ([\d.]+) on Google · (\d+) reviews<br \/><small>as of ([^<]*)</.exec(section).slice(1);
  const asOf = new Date(`${month} 1 UTC`).toISOString().slice(0, 7);
  return {
    summary: {
      source: "google", rating: Number(rating), count: Number(count), as_of: asOf,
      read_url: need(section, /link-arrow" href="([^"]*)"/), write_url: need(section, /class="btn" href="([^"]*)"/),
    },
    reviews: all(section, /<cite>(.*?)<\/cite> · <time datetime="([^"]*)">.*?Rated (\d) out.*?<blockquote>(.*?)<\/blockquote>/gs).map(([author, date, stars, text], index) => ({
      id: `google-${index + 1}`, source: "google", author: decodeEntities(author), rating: Number(stars), recommends: null,
      date, text: decodeEntities(text), source_url: null, hidden: false, order: index + 1, pages: ["*"],
    })),
  };
}

const listingPaths = config.listing_pages.map((page) => page.path);
const slugs = readdirSync(join(from, "products")).sort()
  .filter((name) => existsSync(join(from, "products", name, "index.html")) && !listingPaths.includes(productPath(name)));
const products = slugs.map((slug) => {
  try {
    return extractProduct(slug);
  } catch (error) {
    throw new Error(`${slug}: ${error.message}`);
  }
});

const extraTiles = [];
const markedPages = config.listing_pages.map((page) => {
  const html = readPage(page.path).replace(/^ *<!-- \/?site-build:tiles.*-->\n/gm, "");
  const itemList = JSON.parse(between(html, '<script type="application/ld+json">', "</script>"))["@graph"].find((item) => item["@type"] === "ItemList");
  const ownTiles = new Map(itemList.itemListElement.map((item) => [`${item.url}|${item.name}`, item]));
  const remaining = [...page.listings];
  const marked = html.replace(TILE_LISTS[page.layout], (_, start, tiles, end) => {
    const listing = remaining.shift();
    for (const { href, ...tile } of extractTiles(tiles, listing)) {
      // The structured data names the tiles that show the product they open.
      if (!ownTiles.has(`${config.origin}/${href}|${tile.name}`)) {
        const { listing, order, ...look } = tile;
        extraTiles.push({ listing, order, href, ...look });
        continue;
      }
      const product = products.find((candidate) => productPath(candidate.slug) === href);
      for (const [key, value] of Object.entries(tileDefaults(product))) if (tile[key] === value) delete tile[key];
      product.listings.push(tile);
    }
    const [open, close] = markers("tiles", listing);
    const indent = `${/^ */.exec(end)[0]}  `;
    return `${start}${indent}${open}\n${tiles}${indent}${close}\n${end}`;
  });
  if (remaining.length) throw new Error(`${page.path}: no tiles found for ${remaining.join(", ")}`);
  return [page.path, marked];
});

// Delivery and FAQ text that every page repeats becomes the shared default.
const mostCommon = (key) => {
  const counts = Map.groupBy(products.map((product) => product[key]), (value) => JSON.stringify(value));
  return [...counts.values()].sort((a, b) => b.length - a.length)[0][0];
};
const reviews = extractReviews(readPage(productPath(slugs[0])));
const defaults = { delivery: mostCommon("delivery"), faq: mostCommon("faq"), reviews: { show: true, limit: 5 } };
for (const product of products) {
  for (const key of ["delivery", "faq"]) if (isDeepStrictEqual(product[key], defaults[key])) delete product[key];
}

mkdirSync(dirname(DATA_FILE), { recursive: true });
writeFileSync(DATA_FILE, `${JSON.stringify({ version: 1, defaults, products, extra_tiles: extraTiles, reviews }, null, 2)}\n`);
for (const [path, html] of markedPages) writeFileSync(join(REPO, path, "index.html"), html);
console.log(JSON.stringify({ products: products.length, extra_tiles: extraTiles.length }));
