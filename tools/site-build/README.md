# Site generator

Turns `data/products.json` and `data/reviews.json` into the static pages. Node 24, no dependencies.

    data/products.json ──┐
    data/reviews.json ───┼─> products/<slug>/index.html       whole file
    images in assets/ ───┘   products/index.html              tiles and ItemList data only
                             products/{iphone,mac,ipad,accessories}/index.html   same
                             about/index.html                 reviews block only
                             sitemap.xml                      whole file

Do not edit a generated file by hand: the next build overwrites it. Change the
data, or the template when every product page should change.

**Not generated:** the home page. Its product cards are written by hand, and so
are `contact/`, `privacy/`, the text around the tiles on the listing pages and
the rest of `about/`.

In hand-written pages the generated parts sit between two comments, such as
`<!-- site-build:tiles:mac -->` and `<!-- /site-build:tiles -->`, or
`<!-- site-build:reviews:about -->` and `<!-- /site-build:reviews -->`. Keep both
comments and edit only outside them.

## Commands

    node tools/site-build/build.mjs [--only <slug>] [--prune] [--check]

| Option | Effect |
| --- | --- |
| none | Writes every product page, the listing tiles, the About reviews and the sitemap. Files that would not change are left alone. |
| `--only <slug>` | Writes that product page and nothing else. For a preview; run a full build before committing, or the other files go stale. |
| `--prune` | Also deletes `products/<slug>/` for products no longer in the data. Without it they are only reported. |
| `--check` | Writes nothing and reports what the same command without `--check` would do. |

| Exit code | Meaning |
| --- | --- |
| 0 | Done. With `--check`: nothing to do. |
| 1 | `--check` found files to write or delete, or has a warning. |
| 2 | Wrong usage or bad data. Nothing was written. Everything is checked and rendered before the first write. |

Standard output is one line of JSON; messages for people go to standard error.

    {"written":["products/iphone-17/index.html"],"deleted":[],"unchanged":39,"orphaned":[],"warnings":[]}
    {"errors":["products/iphone-17: there is no icon assets/images/icons/rocket.svg"]}

`deleted` and `orphaned` are folders such as `products/iphone-17/`. `orphaned`
lists the pages `--prune` would delete. `warnings` says when `about/index.html`
has lost its reviews block: the build goes on, but its reviews are not updated.
Wrong usage prints no JSON.

From Node, `import { build } from "./tools/site-build/build.mjs"` and call
`build({ root, only, prune, check })`: same result object, and bad data throws
an error with a `problems` list.

Tests:

    node --test tools/site-build/test/*.test.mjs

They run on a small frozen site in `test/fixtures/`, in a temp folder. Do not make
them read the live `data/`: an admin save would then fail CI and block every
deploy. For the live data, CI runs `build.mjs --check --prune`.

## Saving from the admin

1. Change `data/products.json` and write it with `JSON.stringify(data, null, 2) + "\n"`.
   Set the product's `lastmod` to today.
2. Run `build.mjs --prune`. On exit code 2, show `errors` and restore the files.
3. Run `python3 .github/scripts/check_site.py`. It catches what the generator
   does not look at: two pages with the same title, and links from hand-written
   pages (the home page) to a deleted product.
4. Commit `data/`, `products/`, `about/index.html`, `sitemap.xml` and any new images together.

## The data

`data/schema/product.schema.json` describes every field and is what the build
checks against, so it is always the truth. `#/$defs/product` is a single
product, and its `required` list is what a new product needs.

- **Plain text or HTML.** Names, alt texts and SEO fields are plain text: type
  `iPad Air 11" (M4)`, the generator escapes it. Fields with format `inline-html`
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
  another product's page through `href`. Deleting that product is refused until
  the tile is changed or removed.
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

All WebP. The data holds the name without folder, size and extension, and the
build reads the real width and height from the files. Both sizes must exist.

| Picture | Files | In the data |
| --- | --- | --- |
| Main photo | `assets/images/products/<slug>.webp` (1360 px) and `<slug>-680.webp` | `<slug>` |
| Colour | `<slug>-color-<colour-slug>.webp` and `<slug>-color-<colour-slug>-680.webp` | `<slug>-color-<colour-slug>` |
| Box photo | `assets/images/pdp/box/<slug>.webp` (1120 px) and `<slug>-560.webp` | `<slug>` |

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

3. Run the build, then `python3 .github/scripts/check_site.py`.

To delete one, remove its entry and run the build with `--prune`.

## Files here

- `build.mjs`: the command. `lib/`: one module per output, plus data checks.
- `templates/product.html.tmpl`: the whole product page. A change here (a script
  tag, the footer) reaches all product pages; make the same change by hand in
  the other pages. `reviews.html.tmpl` is the reviews section of a product page,
  `reviews-block.html.tmpl` the block on the About page with its heading, and
  `fragments.mjs` the repeated pieces. The files are not named `.html` because
  `check_site.py` would read them as pages.
- `config.json`: static pages, listing pages, pages with a reviews block,
  category and status names.
- `extract.mjs`: the one-off migration from the hand-written pages. It refuses to
  run once `data/products.json` exists.
