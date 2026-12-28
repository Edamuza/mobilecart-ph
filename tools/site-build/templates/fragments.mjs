// The repeated pieces of the product and listing pages. Every argument that is
// not marked html is plain text and is escaped here.
import { escapeAttr, escapeName, escapeText } from "../lib/html.mjs";

const SIZES = {
  hero: "(max-width: 767px) calc(100vw - 40px), (max-width: 1024px) calc(50vw - 64px), min(calc(35vw - 52px), 612px)",
  thumb: "auto, (max-width: 767px) calc(20vw - 14px), min(7vw, 116px)",
  box: "auto, clamp(240px, 26vw, 500px)",
  shelf: "(max-width: 640px) min(78vw - 31.2px, 70.2vw), (max-width: 1000px) calc(50vw - min(5vw, 48px) - 10px), (max-width: 1024px) calc(25vw - 39px), (max-width: 1280px) calc(217px + (100vw - 1024px) * 0.018), min(18.49vw - 15px, 340px)",
  grid: "(max-width: 1000px) calc(50vw - clamp(20px, 5vw, 48px) - 8px), (max-width: 1024px) calc(25vw - 36px), (max-width: 1280px) calc(220px + (100vw - 1024px) * 0.018), min(18.49vw - 12px, 343px)",
};
const STAR = "&#9733;";
const NO_STAR = "&#9734;";

const srcset = (image, root) => `${root}${image.smallPath} ${image.smallWidth}w, ${root}${image.path} ${image.width}w`;
const dimensions = (image) => `width="${image.width}" height="${image.height}"`;
const lines = (items, line) => items.map((item, index) => `${line(item, index)}\n`).join("");

export const stars = (count) => STAR.repeat(count) + NO_STAR.repeat(5 - count);

export const badges = (labels) =>
  labels.length
    ? `          <div class="buy__badges">\n${lines(labels, (label) => `            <span class="chip">${escapeText(label)}</span>`)}          </div>\n`
    : "";

/** `colours`: [{ name, hex, image (from Images.get) or null, selected }] */
export const swatches = (colours, root) => {
  const selected = escapeText(colours.find((colour) => colour.selected).name);
  const swatch = ({ name, hex, image, selected }) => {
    const label = escapeAttr(name);
    const photo = image ? ` data-image="${root}${image.path}" data-srcset="${srcset(image, root)}"` : "";
    return `            <button class="swatch" type="button" style="--swatch:${hex}" aria-pressed="${selected}" data-colour="${label}"${photo} aria-label="${label}"></button>`;
  };
  return `
        <fieldset class="option" data-reveal>
          <legend class="option__label">Color <span data-colour-name>${selected}</span></legend>
          <div class="swatches" data-swatches>
${lines(colours, swatch)}          </div>
        </fieldset>
`;
};

export const capacities = (optionsHtml) =>
  optionsHtml.length
    ? `            <div class="capacities" data-capacities>\n${lines(optionsHtml, (html, index) => `              <button class="capacity" type="button" aria-pressed="${index === 0}"><span>${html}</span></button>`)}            </div>\n`
    : "";

/** The main photo and, when there is more than one picture, the arrows and thumbnails. `pictures`: [{ image, label, alt }] */
export const gallery = (hero, alt, pictures, root) => {
  const main = `          <img ${dimensions(hero)} class="pdp-hero__art" src="${root}${hero.path}" srcset="${srcset(hero, root)}" sizes="${SIZES.hero}" alt="${escapeAttr(alt)}" loading="eager" fetchpriority="high" />\n`;
  if (pictures.length < 2) return `${main}        </div>\n`;
  const thumb = ({ image, label, alt }) =>
    `          <li><button class="pdp-thumb" type="button" data-full="${root}${image.path}" data-srcset="${srcset(image, root)}" aria-label="${escapeAttr(label)}"><img ${dimensions(image)} src="${root}${image.path}" srcset="${srcset(image, root)}" sizes="${SIZES.thumb}" alt="${escapeAttr(alt)}" loading="lazy" /></button></li>`;
  return `${main}          <button class="round-btn gallery__prev" type="button" data-gallery-prev aria-label="Previous image"><img src="${root}assets/images/icons/arrow-left.svg" alt="" /></button>
          <button class="round-btn gallery__next" type="button" data-gallery-next aria-label="Next image"><img src="${root}assets/images/icons/arrow-right.svg" alt="" /></button>
        </div>
        <ul class="pdp-thumbs">
${lines(pictures, thumb)}        </ul>
`;
};

export const placeholderGallery = (placeholder, root) =>
  `          <img ${dimensions(placeholder)} class="pdp-hero__art" src="${root}${placeholder.path}" alt="${escapeAttr(placeholder.alt)}" fetchpriority="high" />\n        </div>\n`;

export const features = (items, root) =>
  lines(items, ({ icon, title, text }) => `      <li class="feature" data-reveal><img src="${root}assets/images/icons/${icon}.svg" alt="" /><div><b>${title}</b><small>${text}</small></div></li>`);

export const boxImage = (image, alt, root) =>
  `<img ${dimensions(image)} src="${root}${image.path}" srcset="${srcset(image, root)}" sizes="${SIZES.box}" alt="${escapeAttr(alt)}" decoding="async" loading="lazy" />`;

export const placeholderBoxImage = (placeholder, root) =>
  `<img ${dimensions(placeholder)} src="${root}${placeholder.path}" alt="${escapeAttr(placeholder.alt)}" decoding="async" loading="lazy" />`;

export const boxItems = (itemsHtml) => lines(itemsHtml, (html) => `            <li data-reveal>${html}</li>`);
export const boxNote = (html) => (html ? `          <p data-reveal>${html}</p>\n` : "");
export const specs = (items) => lines(items, ({ term, detail }) => `            <dt>${term}</dt><dd>${detail}</dd>`);
export const paragraphs = (itemsHtml) => lines(itemsHtml, (html) => `          <p>${html}</p>`);
export const faq = (items) => lines(items, ({ q, a }) => `          <h3>${q}</h3>\n          <p>${a}</p>`);

/**
 * One review. `verdict` is { stars } or { text }; `source` is null for Google,
 * the section's own source; `attributes` go on the <figure> as they are.
 */
const review = ({ author, month, monthLabel, verdict, source, text }, attributes) => `        <figure class="review"${attributes}>
          <figcaption><cite>${escapeText(author)}</cite> · <time datetime="${month}">${monthLabel}</time>${source ? ` · ${escapeText(source)}` : ""}</figcaption>
          ${verdict.text ? `<small>${escapeText(verdict.text)}</small>` : `<span class="stars" role="img" aria-label="Rated ${verdict.stars} out of 5">${stars(verdict.stars)}</span>`}
          <blockquote>${escapeText(text)}</blockquote>
        </figure>
`;

/** The row of reviews, or nothing when there are none. */
export const reviewTrack = (label, reviews, attributes = () => "") =>
  reviews.length
    ? `      <div class="reviews__track" role="group" aria-label="${escapeAttr(label)}" tabindex="0">\n${reviews.map((item, index) => review(item, attributes(index))).join("")}      </div>\n`
    : "";

/** On a hand-written page the reviews rise into view one after the other. */
export const staggeredReveal = (index) => ` data-reveal="rise" data-reveal-watch=".reviews" data-reveal-delay="${index * 130}"`;

/** A tile of a "shelf" (/products/) or a "grid" (category page). */
export const tile = ({ href, name, image, alt, hoverImage, eager, gapBefore }, layout, root) => {
  const [open, close] = layout === "shelf" ? ["<div>", "</div>"] : ["<li data-reveal>", "</li>"];
  const lazySizes = `sizes="auto, ${SIZES[layout]}"`;
  const loading = eager ? `sizes="${SIZES[layout]}" alt="${escapeAttr(alt)}" loading="eager" fetchpriority="high"` : `${lazySizes} alt="${escapeAttr(alt)}" loading="lazy"`;
  const hover = hoverImage
    ? `<img ${dimensions(hoverImage)} class="tile__alt" data-src="${root}${hoverImage.path}" data-srcset="${srcset(hoverImage, root)}" ${lazySizes} alt="" loading="lazy" decoding="async" />`
    : "";
  return `${gapBefore ? "          \n" : ""}          ${open}
            <a class="tile" href="${root}${href}">
              <div class="tile__media"><img ${dimensions(image)} src="${root}${image.path}" srcset="${srcset(image, root)}" ${loading} decoding="async" />${hover}</div>
              <p class="tile__name">${escapeName(name)}</p>
            </a>
          ${close}
`;
};
