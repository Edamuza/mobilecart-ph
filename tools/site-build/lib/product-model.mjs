// What a product entry implies but does not spell out. The renderer uses these
// to fill in the page; extract.mjs uses them to leave defaults out of the data.

const colourImage = (product, name) => product.colours.find((colour) => colour.name === name)?.image ?? null;

/** Gallery entries, spelled out or implied by the colours. */
export function galleryEntries(product) {
  if (product.gallery) return product.gallery;
  const withPhoto = product.colours.filter((colour) => colour.image).map((colour) => colour.name);
  const isDefault = (name) => name === product.default_colour;
  return [...withPhoto.filter(isDefault), ...withPhoto.filter((name) => !isDefault(name))].map((colour) => ({ colour }));
}

/** Gallery pictures as { image (base name), label, alt }. */
export const galleryPictures = (product) =>
  galleryEntries(product).map((entry, index) =>
    entry.colour
      ? { image: colourImage(product, entry.colour), label: `View ${entry.colour}`, alt: `${product.name} in ${entry.colour}` }
      : { image: entry.image, label: `View image ${index + 1}`, alt: entry.alt });

/** Base name of the main photo, or null when the product has none. */
export const mainImage = (product) => colourImage(product, product.default_colour) ?? galleryPictures(product)[0]?.image ?? null;

/** Every photo of the product once: the main one, the colours, then the rest of the gallery. */
export const allImages = (product) =>
  [...new Set([mainImage(product), ...product.colours.map((colour) => colour.image), ...galleryPictures(product).map((picture) => picture.image)])].filter(Boolean);

export const defaultCapacityLabel = (product) => (product.capacities.length ? "Capacity" : "Quantity");

/** What a listing tile shows unless the listing entry says otherwise. */
export const tileDefaults = (product) => ({
  name: product.name,
  image: mainImage(product),
  alt: product.default_colour ? `${product.name} in ${product.default_colour}` : product.name,
});

export const productPath = (slug) => `products/${slug}/`;
