# MobileCart PH

Astro 7.5.3 builds the public site as static HTML. Use Node.js 24 and npm at the repository root.

## Develop

```sh
npm ci
npm run dev
```

Open the local URL printed by Astro. Edit the routes in `src/pages/` and the shared layout, components and page helpers in `src/`. See [the page API](src/README.md) for examples.

The admin edits `data/products.json` and `data/reviews.json` directly. The build validates the catalog against `data/schema/product.schema.json`, checks product references and images, and validates the review data. Product images belong in `public/assets/images/products/` and box images in `public/assets/images/pdp/box/`. Keep the matching small WebP files alongside them.

## Build and preview

```sh
npm run build
npm run preview
```

The build writes each route to a directory with an `index.html` in `dist/`. Files in `public/` are copied unchanged, except CSS, JavaScript and fonts: the build minifies the CSS and JavaScript and gives all three content-hashed names (`style.<8 hex>.css`), rewriting every reference in the built pages (`src/integrations/optimize.mjs`). Serve only `dist/` as the public site. See [deployment instructions](deploy/README.md) for production.

## Compare a build with a reference

Use an exported copy of the previous static site as the reference, with its HTML pages, sitemap and robots file at the root.

```sh
node scripts/parity.mjs --golden /path/to/reference --dist dist
node scripts/parity.mjs --golden /path/to/reference --page privacy/
```

The full check compares routes, metadata, structured data, headings, visible text, links, images, scripts, stylesheets, sitemap entries and robots directives. A single-page check skips the sitemap and robots file. Differences cause a nonzero exit.
