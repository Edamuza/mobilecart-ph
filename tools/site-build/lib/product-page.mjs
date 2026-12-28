// One product entry -> products/<slug>/index.html
import { config } from "./data.mjs";
import { escapeAttr, escapeName, escapeText, fillTemplate, jsonLine, toPlainText } from "./html.mjs";
import { allImages, defaultCapacityLabel, galleryPictures, mainImage, productPath } from "./product-model.mjs";
import { renderReviews } from "./reviews.mjs";
import * as fragments from "../templates/fragments.mjs";

const ROOT = "../../";
const absolute = (path) => `${config.origin}/${path}`;

/** `site` is { defaults, reviews, images, templates }. */
export function renderProductPage(product, site) {
  const { images, templates } = site;
  const photo = (base) => (base ? images.get("product", base) : null);
  const hero = photo(mainImage(product));
  const placeholder = config.placeholder_image;
  const category = config.categories[product.category];
  const crumb = { label: product.breadcrumb_label ?? category.label, path: category.path };
  const faq = product.faq ?? site.defaults.faq;
  const share = shareImage(product, hero, images);

  return fillTemplate(templates.product, {
    title: escapeText(product.seo.title),
    title_attr: escapeAttr(product.seo.title),
    description_attr: escapeAttr(product.seo.description),
    url: absolute(productPath(product.slug)),
    og_image: absolute(share.path),
    og_width: share.width,
    og_height: share.height,
    og_alt: escapeAttr(share.alt),
    twitter_card: share.width > share.height ? "summary_large_image" : "summary",
    json_ld: structuredData(product, crumb, faq),
    crumb_href: ROOT + crumb.path,
    crumb_label: escapeText(crumb.label),
    name: escapeName(product.name),
    badges: fragments.badges(product.badges),
    stock_class: product.status === "in_stock" ? "stock__state" : `stock__state stock__state--${product.status}`,
    stock_state: escapeText(config.statuses[product.status]),
    stock_note: product.stock_note,
    colours: product.colours.length
      ? fragments.swatches(product.colours.map((colour) => ({ ...colour, image: photo(colour.image), selected: colour.name === product.default_colour })), ROOT)
      : hero ? "\n\n" : "\n",
    capacity_label: escapeText(product.capacity_label ?? defaultCapacityLabel(product)),
    capacities: fragments.capacities(product.capacities),
    gallery: hero
      ? fragments.gallery(hero, product.name, galleryPictures(product).map((picture) => ({ ...picture, image: photo(picture.image) })), ROOT)
      : fragments.placeholderGallery(placeholder, ROOT),
    features: fragments.features(product.features, ROOT),
    heading: product.heading ?? escapeName(product.name),
    description: product.description,
    box_image: product.box.image
      ? fragments.boxImage(images.get("box", product.box.image), product.name, ROOT)
      : fragments.placeholderBoxImage(placeholder, ROOT),
    box_items: fragments.boxItems(product.box.items),
    box_note: fragments.boxNote(product.box.note),
    specs: fragments.specs(product.specs),
    delivery: fragments.paragraphs(product.delivery ?? site.defaults.delivery),
    faq: fragments.faq(faq),
    reviews: renderReviews(product.slug, site.reviews, { ...site.defaults.reviews, ...product.reviews }, templates.reviews),
  });
}

function shareImage(product, hero, images) {
  const custom = product.seo.share_image;
  if (custom) return { ...images.get("product", custom.image), alt: custom.alt };
  if (hero) return { ...hero, alt: product.name };
  const { path, alt } = config.fallback_share_image;
  return { path, alt, ...images.size(path) };
}

function structuredData(product, crumb, faq) {
  const url = absolute(productPath(product.slug));
  const photos = allImages(product).map((base) => absolute(`assets/images/products/${base}.webp`));
  const colours = product.colours.map((colour) => colour.name);
  const questions = faq.filter((item) => item.in_schema !== false);
  const crumbs = [["Home", absolute("")], [crumb.label, absolute(crumb.path)], [product.name, url]];
  const graph = [
    {
      "@type": "WebPage", "@id": `${url}#webpage`, url, name: product.seo.title, inLanguage: "en-PH",
      publisher: { "@type": "Organization", "@id": `${config.origin}/#store`, name: "MobileCart PH" },
      breadcrumb: { "@id": `${url}#breadcrumb` },
      mainEntity: { "@id": `${url}#product` },
    },
    {
      "@type": "BreadcrumbList", "@id": `${url}#breadcrumb`,
      itemListElement: crumbs.map(([name, item], index) => ({ "@type": "ListItem", position: index + 1, name, item })),
    },
    {
      "@type": "Product", "@id": `${url}#product`, name: product.name, url, description: toPlainText(product.description),
      brand: { "@type": "Brand", name: product.brand },
      itemCondition: "https://schema.org/NewCondition",
      ...(photos.length && { image: photos }),
      ...(colours.length && { color: colours }),
    },
    ...(questions.length ? [{
      "@type": "FAQPage", "@id": `${url}#faq`,
      mainEntity: questions.map(({ q, a }) => ({ "@type": "Question", name: toPlainText(q), acceptedAnswer: { "@type": "Answer", text: toPlainText(a) } })),
    }] : []),
  ];
  return graph.map((node) => `    ${jsonLine(node)}`).join(",\n");
}
