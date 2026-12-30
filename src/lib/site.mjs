import { getEntry } from "astro:content";
import { createRequire } from "node:module";
import { toPlainText } from "../../tools/site-build/lib/html.mjs";
import { allImages, defaultCapacityLabel, galleryPictures, mainImage, productPath } from "../../tools/site-build/lib/product-model.mjs";
import { config, images } from "./catalog.mjs";
import store from "./store.json" with { type: "json" };

export { config, images, srcset } from "./catalog.mjs";
// The generator reads config.json relative to its own import.meta.url.
// Load it directly in Node so bundling cannot move that lookup into dist/.
const require = createRequire(process.cwd() + "/package.json");
export const { listingTiles } = require("./tools/site-build/lib/listing-page.mjs");
export { reviewsFor } from "./reviews.mjs";

async function document(name) {
  const entry = await getEntry(name, "site");
  if (!entry) throw new Error(`Missing data/${name}.json`);
  return entry.data;
}
export const getProducts = () => document("products");
export const getReviews = () => document("reviews");

const absolute = (path) => new URL(path, config.origin).href;
const home = { label: "Home", path: "/" };
const publisher = { "@type": "Organization", "@id": store["@id"], name: store.name };
const webPage = (url, name, type = "WebPage") => ({
  "@type": type, "@id": url + "#webpage", url, name, inLanguage: "en-PH",
});

function withBreadcrumbs(page, crumbs, entity) {
  const id = page.url + "#breadcrumb";
  return [
    {
      ...page, publisher, breadcrumb: { "@id": id },
      ...(entity && { mainEntity: { "@id": entity["@id"] } }),
    },
    {
      "@type": "BreadcrumbList", "@id": id,
      itemListElement: crumbs.map(({ label, path }, index) => ({
        "@type": "ListItem", position: index + 1, name: label, item: absolute(path),
      })),
    },
    ...(entity ? [entity] : []),
  ];
}

export function staticPage(path, title, description) {
  const url = absolute(path);
  const layout = { path, title, description };
  if (path === "/privacy/") {
    const crumbs = [home, { label: "Privacy Notice", path }];
    const graph = withBreadcrumbs(webPage(url, title), crumbs);
    return { layout: { ...layout, bodyClass: "page-shop page-privacy", graph }, crumbs };
  }
  const types = { "/": "WebPage", "/contact/": "ContactPage", "/about/": "AboutPage" };
  if (!types[path]) throw new Error(`Unknown static page ${path}`);
  const graph = [store];
  const page = { ...webPage(url, title, types[path]), about: { "@id": store["@id"] } };
  if (path === "/") {
    const id = url + "#website";
    graph.push({ "@type": "WebSite", "@id": id, name: store.name, url, publisher: page.about });
    page.isPartOf = { "@id": id };
    layout.preload = "/assets/images/home/iphone-duo-fold-closed.webp";
  }
  graph.push(page);
  return { layout: { ...layout, bodyClass: "page-" + (path.slice(1, -1) || "home"), graph }, crumbs: [] };
}

const categoryArt = {
  iphone: ["category-hero-phones", "iPhone 18 Pro in four finishes"],
  mac: ["macbook-pro-16-inch-m5-pro", "MacBook Pro 16-inch"],
  ipad: ["ipad-pro-11-inch-wi-fi-m5", "iPad Pro 11-inch"],
  accessories: ["airpods-max", "AirPods Max"],
};

function shareImage(path, alt) {
  return { path, alt, ...images.size(path) };
}

export function listingPage(path, title, description, data) {
  const page = config.listing_pages.find((p) => "/" + p.path === path);
  if (!page) throw new Error(`Unknown listing page ${path}`);
  const url = absolute(path);
  const listings = {};
  const listed = new Map();
  for (const [i, key] of page.listings.entries()) {
    listings[key] = listingTiles(key, data).map((tile, j) => {
      if (tile.slug && !listed.has(tile.slug)) listed.set(tile.slug, tile.name);
      return { ...tile, eager: Boolean(page.eager_first_tile && i === 0 && j === 0) };
    });
  }
  const crumbs = [home];
  const layout = { path, title, description, bodyClass: "page-shop" };
  let name = "All Products";
  if (page.layout === "grid") {
    const key = page.listings[0];
    name = config.categories[key].label;
    crumbs.push({ label: "Shop", path: "/products/" });
    const [base, alt] = categoryArt[key];
    layout.image = shareImage(`assets/images/products/${base}.webp`, alt);
    layout.twitterCard = "summary";
    layout.bodyClass = "page-category" + (key === "iphone" ? "" : ` page-category--${key}`);
  }
  crumbs.push({ label: name, path });
  layout.graph = withBreadcrumbs(webPage(url, title, "CollectionPage"), crumbs, {
    "@type": "ItemList", "@id": url + "#products", name, numberOfItems: listed.size,
    itemListElement: [...listed].map(([slug, name], i) => ({
      "@type": "ListItem", position: i + 1, name, url: absolute(productPath(slug)),
    })),
  });
  return { layout, crumbs, listings };
}

function productGraph(product, crumbs, faq, url) {
  const photos = allImages(product).map((base) => absolute(`assets/images/products/${base}.webp`));
  const colours = product.colours.map((colour) => colour.name);
  const graph = withBreadcrumbs(webPage(url, product.seo.title), crumbs, {
    "@type": "Product", "@id": url + "#product", name: product.name, url,
    description: toPlainText(product.description),
    brand: { "@type": "Brand", name: product.brand },
    itemCondition: "https://schema.org/NewCondition",
    ...(photos.length && { image: photos }),
    ...(colours.length && { color: colours }),
  });
  const questions = faq.filter((item) => item.in_schema !== false);
  if (questions.length) graph.push({
    "@type": "FAQPage", "@id": url + "#faq",
    mainEntity: questions.map(({ q, a }) => ({
      "@type": "Question", name: toPlainText(q),
      acceptedAnswer: { "@type": "Answer", text: toPlainText(a) },
    })),
  });
  return graph;
}

export function productPage(product, defaults) {
  const path = "/" + productPath(product.slug);
  const category = config.categories[product.category];
  const crumbs = [
    home, { label: product.breadcrumb_label ?? category.label, path: "/" + category.path },
    { label: product.name, path },
  ];
  const photo = (base) => base ? images.get("product", base) : null;
  const hero = photo(mainImage(product));
  const { title, description, share_image: custom } = product.seo;
  const image = custom ? { ...photo(custom.image), alt: custom.alt }
    : hero ? { ...hero, alt: product.name } : undefined;
  const faq = product.faq ?? defaults.faq;
  return {
    layout: {
      path, title, description, image, ogType: "product", bodyClass: "page-pdp",
      graph: productGraph(product, crumbs, faq, absolute(path)),
    },
    crumbs, hero, faq,
    pictures: galleryPictures(product).map((p) => ({ ...p, image: photo(p.image) })),
    colours: product.colours.map((c) => ({ ...c, image: photo(c.image), selected: c.name === product.default_colour })),
    boxImage: product.box.image ? images.get("box", product.box.image) : null,
    capacityLabel: product.capacity_label ?? defaultCapacityLabel(product),
    stockClass: product.status === "in_stock" ? "stock__state" : `stock__state stock__state--${product.status}`,
    stockState: config.statuses[product.status],
    delivery: product.delivery ?? defaults.delivery,
    reviewSettings: { ...defaults.reviews, ...product.reviews },
  };
}
