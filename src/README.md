# Page API

Import helpers from `src/lib/site.mjs`, the layout from `src/layouts/BaseLayout.astro`, and components from `src/components/<Name>.astro`. Examples omit imports. Pass plain strings, including literal ampersands. Only schema-validated inline HTML fields should use `set:html`.

## Data and page helpers

- `const data = await getProducts()` returns the complete products document, including `data.products`, `data.defaults` and `data.extra_tiles`. `const { summary, reviews } = await getReviews()` reads the separate reviews document. Each collection holds one entry named `site` to preserve order and validate the entire document together.
- `const page = staticPage("/about/", title, description)` handles `/`, `/about/`, `/contact/` and `/privacy/`. Returns `{ layout, crumbs }`. Home includes its preload. Privacy has breadcrumbs.
- `const page = listingPage("/products/mac/", title, description, data)` handles the five listing routes. Returns `{ layout, crumbs, listings }`. Each key in `listings` is a listing name such as `mac` or `products-iphone`. The arrays contain ordered tiles including extras, with eager loading already assigned. ItemList counts each real product once.
- `const page = productPage(product, data.defaults)` returns `{ layout, crumbs, hero, pictures, colours, boxImage, capacityLabel, stockClass, stockState, delivery, faq, reviewSettings }`. The hero and box image are null for placeholders. Pictures and colours have resolved image objects. Colours also have `selected`. Use `config.placeholder_image` for placeholders.
- `const tiles = listingTiles("mac", data)` gives raw tiles. `const image = images.get("product", "iphone-17")` or `images.get("box", base)` returns `{ path, width, height, smallPath, smallWidth }`. Use `src={"/" + image.path}` and `srcset={srcset(image)}`. `config.listing_pages` and `config.static_pages` expose sitemap inputs.
- `const shown = reviewsFor("about", reviews, data.defaults.reviews.limit)` selects visible reviews, pinned first, then wildcard, in display order.

## Components

- `<BaseLayout {...page.layout}>…</BaseLayout>` renders the full document including `<main id="main">`. Supply only the contents of main. Required props are `path` (root-relative with trailing slash), `title`, `description`, `bodyClass`, `graph` (JSON-LD nodes). Optional props are `image` ({ path, width, height, alt }), `ogType`, `twitterCard`, `robots`, `preload`.
- Layout internals are `<Head {...page.layout} />`, `<JsonLd graph={page.layout.graph} />` (inside Head), `<Header path="/about/" />`, `<Footer />` and `<Scripts />`. Header selects Shop for all product routes.
- `<Breadcrumbs items={page.crumbs} />` renders the nav with fade. Items are `{ label, path }`. For product details use `<div class="breadcrumbs-bar"><Breadcrumbs items={page.crumbs} fade={false} /></div>`.
- `{page.listings.mac.map(tile => <ProductTile tile={tile} layout="grid" />)}` includes the list item. Use `layout="shelf"` for the div wrapper on /products/.
- `<Reviews page="about" />` renders the entire About reviews section. Use `<Reviews page={product.slug} settings={page.reviewSettings} />` for product details. Settings are `{ show, limit }` and default to the catalog settings.
- `<ReviewCard review={shown[0]} index={0} />` takes a raw review. Supply a zero-based index for staggered About animations and omit it for product pages.

Components use root-relative internal URLs. Image object paths and config paths omit the leading slash. The parity checker resolves HTML links and asset references against each public page URL, preserving queries and fragments. Canonical, social metadata and JSON-LD use absolute production URLs.
