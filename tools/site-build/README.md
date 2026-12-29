# Site data

The rules and helpers behind `data/products.json` and `data/reviews.json`. The
pages themselves are written by Astro (`npm run build`, see `src/README.md`).
What is here is shared by that build and the admin app, so both apply the same
rules. Node 24, no dependencies.

| File | What it holds | Used by |
| --- | --- | --- |
| `config.json` | Static pages, listing pages, pages with a reviews block, category and status names, stand-in pictures | Astro, admin |
| `lib/product-model.mjs` | What a product implies: main photo, gallery, tile defaults, page path | Astro, admin |
| `lib/listing-page.mjs` | `listingTiles`: the tiles of a listing, in order | Astro, admin |
| `lib/schema.mjs` | `schemaProblems`: checks data against `data/schema/product.schema.json` | Astro, admin |
| `lib/html.mjs` | Entities, and which HTML a data field may hold | Astro, admin |
| `lib/images.mjs` | Picture files and their sizes, from the base name | Astro |
| `lib/sitemap.mjs` | `renderSitemap`: `sitemap.xml` from the data and `config.json` | Astro |

The admin loads these files once, so it must be restarted after a change here.

Tests, on frozen data in `test/fixtures/` and never on the live `data/` (an admin
save would then fail CI and block every deploy):

    node --test tools/site-build/test/*.test.mjs

They also cover `.github/scripts/check_site.py`, which checks the built site.

## Changing the data by hand

1. Change `data/products.json` and write it with `JSON.stringify(data, null, 2) + "\n"`.
   Set the product's `lastmod` to today.
2. `npm run build`. Bad data stops it, with a list of what is wrong.
3. `python3 .github/scripts/check_site.py dist`. It catches what the build does
   not look at: two pages with the same title, and links from the home page to a
   deleted product.
4. Commit the data and any new images together. `dist/` is never committed.

The admin does the same for every save: see `admin/README.md`.

## The data

`data/schema/product.schema.json` describes every field and is what the build
checks against, so it is always the truth. `#/$defs/product` is a single
product, and its `required` list is what a new product needs.

- **Plain text or HTML.** Names, alt texts and SEO fields are plain text: type
  `iPad Air 11" (M4)`, the page escapes it. Fields with format `inline-html`
  (description, specs, features, capacities, FAQ, delivery, box) go into the page
  as written: `&` is `&amp;`, and only `<br />` and plain `b strong i em small
  sub sup` tags are allowed.
- **Defaults.** Delivery text and FAQ live once in `defaults`; a product that
  sets its own `delivery` or `faq` replaces the whole list. The WHOOP page has
  its own FAQ because one answer is kept out of its structured data.
- **Main photo.** The photo of `default_colour`, or the first `gallery` picture.
  Also the share image and the default tile image. No photo: the page shows
  the placeholder and shares the store photo.
- **Listings.** `category` sets the breadcrumb only. A product appears on a
  listing page when `listings` says so; most need two entries, a shelf of
  `/products/` (`products-iphone`) and the category page (`iphone`).
- **Extra tiles.** `extra_tiles` are tiles for things without a page, linking to
  another product's page through `href`. The build fails when that product is gone,
  until the tile is changed or removed.
- **Reviews.** The product pages and the About page show the reviews in
  `data/reviews.json` that are not `hidden` and whose `pages` fits: `"*"` is every
  page with reviews, a slug is that product's page, and `"about"` is the About
  page. Reviews pinned to a page by name come first, then `order` decides, at
  most `defaults.reviews.limit`. The rating, count and month come from `summary`.
  Surnames are shortened to an initial. No product may have the slug `about`.
  Without `data/reviews.json`, the copy in `products.json` is used.
- **Review source.** Google reviews carry no label, as the section is about
  Google; others get "Facebook" or "Web". A review added by link
  (`"source": "link"`) belongs to the site its `source_url` is on.
- **Sitemap dates.** Products use their `lastmod`. A listing page uses the newest
  among its products or the date in `config.json`, whichever is later. For
  hand-written pages, update `config.json`.

## Image names

All WebP, in `public/`, which the site serves without that prefix:
`public/assets/x.webp` is `/assets/x.webp`. The data holds the name without
folder, size and extension, and the build reads the real width and height from
the files. Both sizes must exist.

| Picture | Files | In the data |
| --- | --- | --- |
| Main photo | `public/assets/images/products/<slug>.webp` (1360 px) and `<slug>-680.webp` | `<slug>` |
| Colour | `<slug>-color-<colour-slug>.webp` and `<slug>-color-<colour-slug>-680.webp` | `<slug>-color-<colour-slug>` |
| Box photo | `public/assets/images/pdp/box/<slug>.webp` (1120 px) and `<slug>-560.webp` | `<slug>` |

The default colour normally uses the main photo. Some older products use other
names, which is why the data names each file.

## New product

1. Add the images.
2. Add an entry to `products`. A minimal one:

   ```json
   {
     "slug": "iphone-19",
     "name": "iPhone 19",
     "brand": "Apple",
     "category": "iphone",
     "status": "in_stock",
     "stock_note": "Brand new, sealed, with 1 year Apple warranty",
     "lastmod": "2027-09-20",
     "badges": ["NEW RELEASE"],
     "colours": [
       { "name": "Black", "hex": "#222222", "image": "iphone-19" },
       { "name": "Mist Blue", "hex": "#a8bede", "image": "iphone-19-color-mist-blue" }
     ],
     "default_colour": "Black",
     "capacities": ["256GB", "512GB"],
     "features": [{ "icon": "microchip", "title": "A21 Chip", "text": "…" }],
     "description": "…",
     "box": { "image": "iphone-19", "items": ["iPhone 19", "USB-C Charge Cable (1 m)"], "note": "Power adapter is not included." },
     "specs": [{ "term": "Chip", "detail": "…" }],
     "seo": { "title": "iPhone 19, Brand New in Quezon City | MobileCart PH", "description": "…" },
     "listings": [{ "listing": "products-iphone", "order": 5 }, { "listing": "iphone", "order": 5 }]
   }
   ```

3. Build and check, as above.

To delete one, remove its entry and its images.
