# mobilecart.ph admin

Click analytics, and management of the reviews, products and blog posts of mobilecart.ph.
Node 24, no npm dependencies of its own: HTTP, SQLite, crypto and tests all come with Node. It calls `cwebp` for photos, and npm to build the site before a save is sent.

```
npm run dev     # http://localhost:3100/admin/ with a test sign-in, on a scratch copy of the site
npm test
npm start       # production, reads the environment
```

`npm run dev` copies this folder, uncommitted work included, to its own clone and its own local "GitHub" in the system temp folder. Saves there never reach the real repository, so they stay at "Saved" and never turn "On the site". The first save installs the site's packages, so it takes longer. The test sign-in needs `NODE_ENV=development`, `ADMIN_DEV_LOGIN=1` and a `PUBLIC_ORIGIN` on `http://localhost` or `http://127.0.0.1`; with anything else the app does not start.

**Tests** build their own small site from `test/fixtures/catalogue.json`, a frozen copy of the catalogue. They never read `data/`, product photos or `src/pages/`, because owners change the first two from the admin and CI must stay green when they do. They do use this checkout's data rules (`tools/site-build/`), `check_site.py`, `src/` without its pages except those of the blog, CSS and shared images. When the data needs a new field, add it to the fixture by hand.

Most tests build that site with `test/fixtures/stub-build.js` instead of Astro, to be quick. "The real npm run build" uses Astro and the pages in `test/fixtures/pages/`. "A post through the real npm run build" does the same for the blog, once `src/pages/blog/` exists. Both need `npm ci` in the main folder first: without it, they are skipped, except in CI, where they fail.

## How it works

| Part | File |
|---|---|
| Routes, sessions, CSRF checks | `src/app.js`, `src/auth.js`, `src/http.js` |
| `/api/collect` (public) | `src/collect.js`, sent by `assets/js/track.js`; clean-up in `src/retention.js` |
| Reports | `src/analytics.js` |
| Reviews and imports | `src/reviews.js`, `src/importers.js` |
| Saving to the site | `src/publish.js` |
| Products | `src/products.js`, `src/product-form.js`, `src/product-merge.js`, `src/photos.js` |
| Blog posts | `src/post-routes.js`, `src/posts.js`, `src/post-form.js` (rules), `src/post-file.js` (file format), `src/markdown.js` (preview) |
| Two people editing at once | `src/merge.js` |
| Pages of the admin | `src/views/`, `public/` |

**Saving.** Saves run one at a time: pull `main`, change `data/*.json` or `content/posts/` (and photos), run `npm run build`, run `.github/scripts/check_site.py dist`, commit, push to `main`. Before the build, `npm ci` runs if `package-lock.json` is not the one installed last. The build is only a test: `dist/` is never committed, and the public site is built again from `main`. The page then follows `https://mobilecart.ph/deploy/version` until the commit is live. If any step fails, the clone goes back to `origin/main` and the page shows why. When the push itself breaks off, `main` is fetched and compared first, because the change may have arrived. If GitHub cannot be reached for that either, the page says it is still checking, and settles it on the next contact. A save may only change `data/products.json`, `data/reviews.json`, `content/posts/*.md`, and `.webp` files in the two product photo folders and under `public/assets/images/blog/`, and npm runs without the admin's secrets in its environment.

**Who did what.** The repository is public, so commits are `Admin: <what>` by "MobileCart Admin <admin@mobilecart.ph>". The person's address is only in the `publishes` table, shown on the Saves page.

**`REPO_DIR` must be a clone used by nothing else.** In production, uncommitted work in it is deleted at start-up and before each save. In development the app refuses to continue instead.

**Shared code.** The admin and the Astro build both take their data checks from `../tools/site-build/lib/`, so they apply the same rules. Run it from a full checkout, not from a copy of `admin/` alone.

**Analytics.** One row per view or tap: the minute, page, product, choice, referring host, source, campaign tags and device type. No IP address, user agent, cookie or visitor ID is stored. Addresses are held in memory for up to a minute to limit abuse. Consequences worth knowing:

- Counts are views and taps, not people or sales.
- Newer iPads identify as Macs, so they count as computers.
- Clicks between our own pages have the source `internal` and are left out of "Where visitors come from".
- "Message to Order" buttons count as order clicks even when they open the Instagram profile. Other links to that profile ("Reserve for pick-up", "Send a message") count as contact clicks.
- Colours and options are cut at 80 characters.

Limits, in `src/retention.js` and `src/collect.js`:

- Rows are kept for 400 days, then deleted. This runs at start-up and once a day.
- At most 1,000,000 rows are kept (about 700 MB). Past that, the oldest go first.
- At most 30,000 rows are accepted per day (Manila time). After that, counting stops until the next day, and the dashboard says so.
- Requests are limited per address and in total each minute. IPv6 addresses count per /64 network. Someone with many addresses can still use up a day's 30,000 rows, which loses that day's numbers but cannot fill the disk.

## Server setup

1. **Environment.** Copy `.env.example` to `/etc/mobilecart-admin.env` (`root:mobilecart-admin`, 0640). Leave `NODE_ENV` unset. The app will not start if `ADMIN_DEV_LOGIN` is set outside development.
2. **Tools.** Node 24 with `npm`, `git`, `ssh`, `python3` and `cwebp` (apt package `webp`) must be on the service's `PATH`, and the service must be able to reach `registry.npmjs.org`. The site's packages take about 170 MB in the clone. Without `cwebp` everything but photo upload works, and the upload says what is missing.
3. **Deploy key.** Create a key for the `mobilecart-admin` user (`ssh-keygen -t ed25519`), add the public half under GitHub repo > Settings > Deploy keys with **write access**, and set `GIT_SSH_KEY_PATH`. The clone's `origin` must be the SSH address (`git@github.com:...`). If `main` has branch protection, the key must be allowed to push.
4. **GitHub's host key.** It is trusted on first use and saved in `known_hosts` beside the database. To pin it, create that file first from [GitHub's published keys](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints).
5. **nginx.** Allow photo uploads with `client_max_body_size 16m;` for `/admin/`, and set `proxy_read_timeout 120s;` there. Send `/admin/` and `/api/` to `127.0.0.1:3100`, and make sure the existing rules for `.md`, `.py` and dotfiles do not catch them first (`location ^~`). These headers are required, or every visitor shares one rate limit:
   ```
   proxy_set_header X-Real-IP $remote_addr;
   proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
   ```
   `$remote_addr` must already be the visitor's address, not Cloudflare's. Do not log query strings for `/admin/`: Google's callback carries a one-time code.
6. **Restart after code changes.** Saves pull new admin code into the clone, but the running app keeps the old code until its service restarts.
7. **Write access.** The service writes to `REPO_DIR` (with `node_modules/` and `dist/`), to npm's cache in `~/.npm`, and to the folder of `DB_PATH`: the database, `known_hosts`, and `uploads/`, where new photos wait for up to 7 days until their product or post is saved.
8. **Back up** the SQLite file at `DB_PATH`. It is the only copy of the analytics, of who saved what, and of where hidden products were listed.

## Google sign-in (required)

1. In [Google Cloud](https://console.cloud.google.com/projectcreate) create a project with the store's account.
2. Fill in the [consent screen](https://console.cloud.google.com/auth/overview).
3. Create a [client](https://console.cloud.google.com/auth/clients) of type **Web application** with exactly these redirect URIs:
   - `https://mobilecart.ph/admin/auth/callback`
   - `https://mobilecart.ph/admin/connect/google/callback`
4. Put the ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and the allowed accounts in `ADMIN_EMAILS`.

While the app's status is "Testing", each admin must also be added as a [test user](https://support.google.com/cloud/answer/15549945).

## Google review import (optional, needs Google's approval)

Checked against Google's documentation on 2026-12-28.

1. **Ask for access.** The profile must be verified and active for 60+ days and have a website. Submit the [contact form](https://support.google.com/business/contact/api_default) and choose "Application for Basic API Access", using an email that is an owner or manager of the profile. You need the Cloud **project number**. [Requirements](https://developers.google.com/my-business/content/prereqs)
2. **Check approval.** In the Cloud console's quotas page, 0 requests a minute means not approved and 300 means approved.
3. **Enable** Google My Business API, My Business Account Management API and My Business Business Information API in the project.
4. **Publish the OAuth app** ([Audience page](https://console.cloud.google.com/auth/audience)). While it is in "Testing", Google ends the connection [after 7 days](https://developers.google.com/identity/protocols/oauth2#expiration). An unverified published app shows a warning screen and is limited to 100 users in total.
5. In the admin, open Reviews > Import, press **Connect Business Profile**, and sign in with the account that manages the store.
6. Press **Look up the numbers**, put them in `GBP_ACCOUNT_ID` and `GBP_LOCATION_ID`, and restart.

Used: [`GET mybusiness.googleapis.com/v4/accounts/{a}/locations/{l}/reviews`](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/list), scope `https://www.googleapis.com/auth/business.manage`. Google has a newer [Reviews API](https://developers.google.com/my-business/content/reviews-migration), but it is `v1alpha` and Google says not to use alpha features in production. No shutdown date is announced for v4. `mapGoogleReview` already reads the new rating format.

## Facebook review import (optional, expected to end on 21 January 2027)

**Prefer Reviews > Add by link.** Meta's [Recommendation reference](https://developers.facebook.com/docs/graph-api/reference/recommendation/) says reading reviews returns error 12 from Graph API v22.0 on. The import therefore uses v21.0, which Meta's [version table](https://developers.facebook.com/docs/graph-api/changelog/) lists as available until 2027-01-21. After that, calls move to v22.0 and fail. The admin explains this if it happens. Meta's [ratings page](https://developers.facebook.com/docs/graph-api/reference/page/ratings/) does not mention the change, so the documents disagree.

To use it until then:

1. Create an app at [developers.facebook.com/apps](https://developers.facebook.com/apps) and leave it in development mode. The person must have a role on the app and on the Page.
2. In the [Graph API Explorer](https://developers.facebook.com/tools/explorer/) request `pages_show_list`, `pages_read_engagement` and `pages_read_user_content`.
3. Exchange the user token for a [long-lived one](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived), then read the Page token from `/{user-id}/accounts`. Page tokens made this way have no expiry date.
4. Set `FB_PAGE_ID` (a number) and `FB_PAGE_TOKEN`, and restart.

## Not confirmed

None of the imports has run against the real services: that needs the owner's accounts.

- How long Google takes to approve API access (one FAQ says up to 14 days).
- That a development-mode Facebook app can read the Page's reviews without App Review.
- That the Graph API accepts the token in an `Authorization: Bearer` header. It is sent that way to keep it out of URLs; Meta's pages only show `access_token=`.
- The `(Translated by Google)` and `(Original)` markers in review text. When they appear, only the customer's own words are kept.
- That a review keeps its ID between Google's v4 and newer API. Reviews with the same words are skipped either way.

If a customer edits a review after it was imported, the site keeps the earlier words.

## data/reviews.json

Order in the file is the order on the site. `hidden: true` means do not show. `pages` is `["*"]` for every page with reviews, or a list of product folder names. `"about"` in that list stands for the About page, so no product may use that address. `source` is `google`, `facebook` or `link`. Reviews added by link also have `platform`, which is `google` or `facebook`. Facebook recommendations have `rating: null` and `recommends: true` or `false`. Surnames are cut to an initial, as the site already did.

## Products

`data/products.json` and its rules are described in `tools/site-build/README.md`. There is no price field, by owner decision.

- **Text.** People see `&` and new lines; the file gets `&amp;` and `<br />`. Text that was not edited keeps its exact spelling, so a save changes only what was edited. `<b>` and the other tags the schema allows can be typed; anything else is refused.
- **Hide** takes a product off every listing and remembers where it was, for "Show it again". The product page stays, and stays in the sitemap: the data has no "hidden" status.
- **Delete** removes the page and the photos that no other page uses. It is refused while an extra tile or a page written by hand, such as the home page, links to the product. Reviews that were only on its page are hidden.
- **Two people at once.** If someone else changed the product since the form was opened, nothing is saved yet. The form comes back with their other changes added, and shows both versions of every field you both changed. Saving over theirs needs a tick. A failed save can be reopened from its Saves page with everything that was typed, and the same check applies.
- **Not in the form**, and kept as they are: a product's own delivery text, breadcrumb label, review settings and share image, and the tile overrides (name, alt text, image, hover image). `extra_tiles` can be reordered but not edited. Change these in the file.

**Photos.** JPEG, PNG or WebP up to 15 MB, recognised by their bytes. The browser turns the photo upright and centres it on a transparent canvas of the right shape (1360 x 1360, box photos 1120 x 1352), so owners can choose any shape. The server refuses other shapes and writes both sizes with `cwebp`. A replaced photo keeps its file name, so browsers may show the old one for as long as nginx lets them cache images.

## Posts

A post is `content/posts/<address>.md`: front matter, then Markdown. Its pictures are in `public/assets/images/blog/<address>/`. The build checks every post again, with the rules in `src/content.config.ts`; keep `src/post-form.js` in step with them. What only the build refuses is shown on the page of the save, with the address of the post.

- **Drafts** are saved to the repository but not built. The repository is public, so anyone can see a draft's text and photos there, and its photos are also on the site at their own addresses.
- **Dates.** Publishing sets the date to today (Manila) unless there is one. A later date does not delay a post. "Updated" changes only when the box is ticked or a date is typed.
- **Preview** shows what is in the form, without saving. It is drawn by the admin (`src/markdown.js`), not by Astro, and says so. The real build would need a second clone with its own packages, and would make every preview wait for the saves in the queue.
- **Address.** A draft can move: its photos, and other posts that name it as related, follow. The address of a published post is fixed, and stays fixed after it is unpublished, because people may have links to it. The file does not say that a draft was once published, so the admin keeps that in its database (`settings`, `post-public:<address>`); it knows only of posts that were published, saved or unpublished with it. A draft that the text of a published post links to cannot move until that link is taken out.
- **Delete** removes the post, its `.webp` files and its place in the related posts of others. It is refused while the text of a published post links to it. Deleting a product also takes it out of related products.
- **Unpublish** works even when other posts link to it: the build turns links to a draft into plain text, and back into links when it is published again.
- **Two people at once** works as for products. A new cover photo counts as a change even though its address stays the same. If the post was deleted meanwhile, what was typed comes back as a new post.
- **Cover photos** are cut to 1600 x 900 from the middle, in the browser. Pictures inside the text have no upload: a developer adds the file.
- **HTML** is refused everywhere in the text, also inside code, and so are `<https://...>` links.
- **Files written by hand** may use the usual YAML: quotes, lists, `|` and `>` texts, `[a, b]`, `{ a: b }`. Anchors, tags and nested braces are refused, and the Posts page then says which line to change. The admin writes the whole front matter again when it saves, so comments in it are lost.
