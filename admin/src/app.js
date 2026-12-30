import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mainImage } from "../../tools/site-build/lib/product-model.mjs";
import { RANGES, report } from "./analytics.js";
import { createGoogle, createSessions, createVault, FLOW_SECONDS, safeEqual, SESSION_SECONDS } from "./auth.js";
import { createCollector, manilaDay } from "./collect.js";
import { getSetting, setSetting } from "./db.js";
import { cookie, cookieName, FormError, HttpError, readBody, readBytes, readCookies, securityHeaders } from "./http.js";
import { createFacebookReviews, createGoogleReviews, createQueue, GBP_SCOPE } from "./importers.js";
import { createPhotos, cwebp, MAX_PHOTO, postPhoto, sitePhoto } from "./photos.js";
import { createPostRoutes } from "./post-routes.js";
import { releaseProduct } from "./posts.js";
import { schemaProblems } from "../../tools/site-build/lib/schema.mjs";
import { EMPTY_PRODUCT, productProblems, readProductForm } from "./product-form.js";
import {
  createProduct, deleteProduct, editProduct, LISTINGS, orderListing, placeProduct, readCatalogue, readIcons, readListing, readSchema, tilesLinkingTo, versionOf,
} from "./products.js";
import { merge, undone } from "./product-merge.js";
import { createPublisher } from "./publish.js";
import { MAX_PER_DAY, tidyEvents } from "./retention.js";
import { addReviews, arrangeReviews, checkPages, readReviews, reviewFromLink, setGoogleSummary } from "./reviews.js";
import { createSite, SLUG } from "./site.js";
import { dashboard } from "./views/dashboard.js";
import { errorPage, loginPage, page, plural } from "./views/layout.js";
import { orderPage, productPage, productsPage } from "./views/products.js";
import { addPage, importPage, reviewsPage } from "./views/reviews.js";
import { savePage, saveState, savesPage } from "./views/saves.js";

const LOGIN_CALLBACK = "/admin/auth/callback";
const GBP_CALLBACK = "/admin/connect/google/callback";
const MAX_FORM = 512 * 1024;

const asset = (name, type) => ({ type, body: readFileSync(new URL(`../public/${name}`, import.meta.url)) });
// A fixed list held in memory: no request ever turns into a file path.
const ASSETS = new Map([
  ["/admin/assets/admin.css", asset("admin.css", "text/css; charset=utf-8")],
  ["/admin/assets/admin.js", asset("admin.js", "text/javascript; charset=utf-8")],
]);

export function createApp({ config, db, fetch = globalThis.fetch, now = Date.now, log = console.error, encode = cwebp, limits = {}, commands }) {
  const site = createSite(config.repoDir);
  const vault = createVault(config.sessionSecret);
  const sessions = createSessions({ db, vault, config, now });
  const google = createGoogle({ config, vault, fetch, now });
  const googleReviews = createGoogleReviews({ config, db, google, vault, fetch });
  const facebookReviews = createFacebookReviews({ config, fetch });
  const queue = createQueue(db, now);
  const publisher = createPublisher({ config, db, site, commands, fetch, now, log });
  const photos = createPhotos({ dir: join(dirname(config.dbPath), "uploads"), encode, now });
  const collect = createCollector({ db, site, config, maxPerDay: limits.maxPerDay ?? MAX_PER_DAY, now, log });
  const headers = securityHeaders(config);
  const seconds = () => Math.floor(now() / 1000);

  const send = (res, status, type, body, extra = {}) => res.writeHead(status, { ...headers, "Content-Type": type, ...extra }).end(body);
  const sendHtml = (res, markup, status = 200, extra) => send(res, status, "text/html; charset=utf-8", String(markup), extra);
  const redirect = (res, location, extra = {}) => res.writeHead(303, { ...headers, Location: location, ...extra }).end();

  const show = (ctx, title, current, body, status) => sendHtml(ctx.res, page({
    title, current, body, session: ctx.session, flash: sessions.takeFlash(ctx.session), development: config.development,
  }), status);
  const back = (ctx, location, message) => {
    if (message) sessions.flash(ctx.session, message);
    redirect(ctx.res, location);
  };
  const publish = (ctx, what, change, more = {}) => redirect(ctx.res, `/admin/saves/${publisher.start({ what, email: ctx.session.email, change, ...more })}`);

  const reviews = () => {
    try {
      return readReviews(config.repoDir);
    } catch (error) {
      log(`reviews: ${error.message}`);
      throw new HttpError(500, "The review list in the site's files could not be read. Ask your developer to check data/reviews.json.");
    }
  };
  const today = () => manilaDay(seconds());
  const findPost = createPostRoutes({ config, db, photos, publisher, publish, show, back, today });

  async function importFrom(ctx, name, source, sourceUrl) {
    const { reviews: found, skipped, summary } = await source.fetchReviews(sourceUrl);
    if (summary) setSetting(db, "google_summary", JSON.stringify({ ...summary, asOf: today().slice(0, 7) }));
    const added = queue.add(found, reviews().data);
    back(ctx, "/admin/reviews/import", `${name}: ${plural(added, "new review")} to look at, out of ${found.length}.${skipped ? ` ${plural(skipped, "rating")} without words left out.` : ""}`);
  }

  const latestSummary = () => JSON.parse(getSetting(db, "google_summary") || "null");
  const addView = (ctx, extra = {}) => addPage({
    session: ctx.session, places: site.reviewPlaces, waiting: queue.pending(reviews().data).length,
    today: today(), ...extra,
  });

  /* Reached without a session. */
  const open = {
    "GET /admin/login": ({ res, session }) => (session ? redirect(res, "/admin/") : sendHtml(res, loginPage({ devLogin: config.devLogin }))),
    "POST /admin/auth/google": ({ res }) => {
      if (!config.googleClientId) throw new HttpError(503, "Google sign-in is not set up on this server.");
      const { url, flow } = google.begin({ kind: "login", redirectPath: LOGIN_CALLBACK, scope: "openid email", extra: { prompt: "select_account" } });
      redirect(res, url, { "Set-Cookie": cookie(config, "mc_flow", flow, FLOW_SECONDS) });
    },
    [`GET ${LOGIN_CALLBACK}`]: async ({ res, query, cookies }) => {
      const result = await google.finish({ kind: "login", redirectPath: LOGIN_CALLBACK, query, flowCookie: cookies[cookieName(config, "mc_flow")] });
      signIn(res, await google.adminEmail(result));
    },
    "POST /admin/auth/dev": ({ res }) => {
      if (!config.devLogin) throw new HttpError(404, "There is nothing at this address.");
      signIn(res, [...config.adminEmails][0]);
    },
  };
  const signIn = (res, email) => redirect(res, "/admin/", {
    "Set-Cookie": [cookie(config, "mc_session", sessions.create(email), SESSION_SECONDS), cookie(config, "mc_flow", "", 0)],
  });

  /* Everything here needs a session; every POST also needs its CSRF token. */
  const guarded = {
    "POST /admin/logout": (ctx) => {
      sessions.destroy(ctx.session);
      redirect(ctx.res, "/admin/login", { "Set-Cookie": cookie(config, "mc_session", "", 0) });
    },
    "GET /admin/": (ctx) => {
      const asked = Number(ctx.query.get("days"));
      const days = RANGES.includes(asked) ? asked : 30;
      show(ctx, "Overview", "/admin/", dashboard(report(db, days, now()), site.products));
    },

    "GET /admin/reviews": (ctx) => {
      const { data, version } = reviews();
      show(ctx, "Reviews", "/admin/reviews", reviewsPage({
        data, version, places: site.reviewPlaces, session: ctx.session, waiting: queue.pending(data).length, latest: latestSummary(),
      }));
    },
    "POST /admin/reviews/save": (ctx) => {
      const order = ctx.form.getAll("order");
      const wanted = {
        version: ctx.form.get("version") || "",
        order,
        visible: new Set(ctx.form.getAll("visible")),
        pages: new Map(order.map((id) => [id, checkPages(ctx.form.getAll(`pages:${id}`), site.reviewPlaces)])),
      };
      publish(ctx, "Review order, visibility and pages", (repo) => arrangeReviews(repo, wanted));
    },
    "POST /admin/reviews/summary": (ctx) => {
      const latest = latestSummary();
      if (!latest) throw new HttpError(400, "Import from Google first.");
      publish(ctx, "Google rating and review count", (repo) => setGoogleSummary(repo, latest));
    },
    "GET /admin/reviews/add": (ctx) => show(ctx, "Add a review", "/admin/reviews", addView(ctx)),
    "POST /admin/reviews/add": (ctx) => {
      let review;
      try {
        review = reviewFromLink(ctx.form, site.reviewPlaces, today());
      } catch (error) {
        if (!(error instanceof FormError)) throw error;
        return show(ctx, "Add a review", "/admin/reviews", addView(ctx, { form: ctx.form, problems: error.problems }), 400);
      }
      publish(ctx, "Add a review by link", (repo) => {
        if (!addReviews(repo, [review])) throw new HttpError(409, "That review is already on the list.");
      });
    },
    "GET /admin/reviews/import": (ctx) => show(ctx, "Import reviews", "/admin/reviews", importPage({
      session: ctx.session,
      waiting: queue.pending(reviews().data),
      google: { configured: Boolean(config.googleClientId), connected: googleReviews.connected(), ready: googleReviews.ready() },
      facebook: { ready: facebookReviews.ready() },
    })),
    "POST /admin/reviews/import/google": (ctx) => importFrom(ctx, "Google", googleReviews, reviews().data.summary.read_url),
    "POST /admin/reviews/import/facebook": (ctx) => importFrom(ctx, "Facebook", facebookReviews),
    "POST /admin/reviews/queue": (ctx) => {
      const ids = ctx.form.getAll("id");
      const chosen = queue.get(ids);
      if (!chosen.length) return back(ctx, "/admin/reviews/import", "Select at least one review first.");
      if (ctx.form.get("decision") !== "approve") {
        queue.decide(ids, "rejected", ctx.session.email);
        return back(ctx, "/admin/reviews/import", `${plural(chosen.length, "review")} rejected.`);
      }
      publish(ctx, `Add ${plural(chosen.length, "imported review")}`, (repo) => { addReviews(repo, chosen); },
        { done: () => queue.decide(chosen.map((r) => r.id), "approved", ctx.session.email) });
    },

    "POST /admin/connect/google": (ctx) => {
      const { url, flow } = google.begin({
        kind: `gbp:${ctx.session.id_hash}`, redirectPath: GBP_CALLBACK, scope: `openid email ${GBP_SCOPE}`,
        extra: { access_type: "offline", prompt: "consent select_account" },
      });
      redirect(ctx.res, url, { "Set-Cookie": cookie(config, "mc_flow", flow, FLOW_SECONDS) });
    },
    [`GET ${GBP_CALLBACK}`]: async (ctx) => {
      const { tokens } = await google.finish({
        kind: `gbp:${ctx.session.id_hash}`, redirectPath: GBP_CALLBACK, query: ctx.query, flowCookie: ctx.cookies[cookieName(config, "mc_flow")],
      });
      googleReviews.connect(tokens);
      back(ctx, "/admin/reviews/import", "Business Profile connected.");
    },
    "POST /admin/connect/google/ids": async (ctx) => {
      const found = await googleReviews.findIds();
      back(ctx, "/admin/reviews/import", found.length ? `Put these on the server, then restart the admin. ${found.join("; ")}` : "This Google account does not manage any business. Connect with the store's account.");
    },
    "POST /admin/connect/google/disconnect": async (ctx) => {
      await googleReviews.disconnect();
      back(ctx, "/admin/reviews/import", "Business Profile disconnected.");
    },

    "GET /admin/products": (ctx) => show(ctx, "Products", "/admin/products", productsPage({ products: readCatalogue(config.repoDir).products })),
    "GET /admin/products/new": (ctx) => {
      const draft = draftOf(ctx, true);
      const from = ctx.query.get("from") && productOf(ctx.query.get("from"));
      // A copy starts without what must be its own: address, photos and search texts.
      const copy = from && {
        ...from, slug: "", name: "", seo: EMPTY_PRODUCT.seo, box: { ...from.box, image: null }, heading: undefined, gallery: undefined,
        colours: from.colours.map((colour) => ({ ...colour, image: null })),
      };
      showEditor(ctx, draft ?? { product: copy || EMPTY_PRODUCT, listings: from ? from.listings.map((entry) => entry.listing) : [] }, { isNew: true });
    },
    "POST /admin/products/new": addProduct,
    "GET /admin/products/order": (ctx) => {
      const listing = listingOf(ctx);
      show(ctx, "Order on the shop pages", "/admin/products", orderPage({ listing, ...readListing(readCatalogue(config.repoDir), listing), session: ctx.session }));
    },
    "POST /admin/products/order": (ctx) => {
      const listing = listingOf(ctx);
      const wanted = { keys: ctx.form.getAll("tile"), version: ctx.form.get("version") || "" };
      publish(ctx, `Tile order, ${LISTINGS[listing]}`, (repo) => orderListing(repo, listing, wanted));
    },
    "GET /admin/saves": (ctx) => show(ctx, "Saves", "/admin/saves", savesPage({ jobs: publisher.recent(), now: seconds() })),
  };

  /* ---------- Products ---------- */

  function productOf(slug) {
    const product = readCatalogue(config.repoDir).products.find((p) => p.slug === slug);
    if (!product) throw new HttpError(404, "There is no such product.");
    return product;
  }
  function listingOf(ctx) {
    const listing = ctx.query.get("listing") || Object.keys(LISTINGS)[0];
    if (!Object.hasOwn(LISTINGS, listing)) throw new HttpError(404, "There is no such shop page.");
    return listing;
  }
  /** What was submitted in an earlier save, to open a failed one again. */
  function draftOf(ctx, isNew, slug) {
    const job = /^\d{1,12}$/.test(ctx.query.get("draft") || "") && publisher.get(Number(ctx.query.get("draft")));
    const draft = job && JSON.parse(job.draft || "null");
    return draft?.product && draft.isNew === isNew && (isNew || draft.product.slug === slug)
      ? { ...draft, notice: "These are your changes from the save that failed. Nothing is on the site yet." } : null;
  }
  /**
   * `submitted.base` is the product the form was made from. `submitted.was` is set after someone else changed
   * the product meanwhile: the version from before that, to show what a save would undo.
   */
  function showEditor(ctx, submitted, { isNew = false, problems = [], status = problems.length ? 400 : 200 } = {}) {
    const data = readCatalogue(config.repoDir);
    const { product } = submitted;
    show(ctx, isNew ? "Add a product" : product.name, "/admin/products", productPage({
      ...submitted, isNew, problems, session: ctx.session, icons: readIcons(config.repoDir), faq: data.defaults.faq,
      tiles: isNew ? [] : tilesLinkingTo(data, product.slug),
      hidden: !isNew && !data.products.find((p) => p.slug === product.slug)?.listings.length,
    }), status);
  }
  /** Someone else changed the product since `submitted.base`: shows both, for the person to decide. */
  function showMerged(ctx, submitted, current, status) {
    const merged = merge(submitted.base, submitted, current);
    const conflicts = undone(submitted.base, merged, current);
    showEditor(ctx, { ...merged, base: current, was: conflicts.length ? submitted.base : null, conflicts }, { status });
  }
  /** A product sent back by our own form, or null. */
  function readBase(text, slug) {
    try {
      const product = JSON.parse(text);
      return product.slug === slug && !schemaProblems(product, { $ref: "#/$defs/product" }, readSchema(config.repoDir)).length ? product : null;
    } catch { return null; }
  }
  const problemsIn = (submitted, isNew) => productProblems(submitted, { data: readCatalogue(config.repoDir), schema: readSchema(config.repoDir), isNew, photos });

  function addProduct(ctx) {
    const submitted = readProductForm(ctx.form, EMPTY_PRODUCT);
    const problems = problemsIn(submitted, true);
    if (problems.length) return showEditor(ctx, submitted, { isNew: true, problems });
    publish(ctx, `Add ${submitted.product.name}`, (repo) => createProduct(repo, submitted, { photos, today: today() }), { draft: { ...submitted, isNew: true } });
  }
  function saveProduct(ctx, current) {
    const base = readBase(ctx.form.get("base"), current.slug);
    if (!base) throw new HttpError(400, "The form was incomplete. Reload the product and try again.");
    const submitted = { ...readProductForm(ctx.form, base), base };
    const version = versionOf(base);
    if (version !== versionOf(current)) return showMerged(ctx, submitted, current, 409);

    const was = readBase(ctx.form.get("was"), current.slug);
    const conflicts = was ? undone(was, submitted, current) : [];
    const problems = problemsIn(submitted, false);
    if (conflicts.length && ctx.form.get("overwrite") !== "yes") problems.unshift({ field: "overwrite", where: "Changes by someone else", what: "tick the box to overwrite them, or put their text back" });
    if (problems.length) return showEditor(ctx, { ...submitted, was: conflicts.length ? was : null, conflicts }, { problems });
    publish(ctx, `Edit ${submitted.product.name}`, (repo) => editProduct(repo, current.slug, submitted, { photos, today: today(), version }), { draft: { ...submitted, isNew: false } });
  }

  const productRoute = (ctx, slug) => {
    const product = productOf(slug);
    if (ctx.req.method === "POST") return saveProduct(ctx, product);
    const draft = draftOf(ctx, false, slug);
    if (!draft) return showEditor(ctx, { product, base: product, listings: product.listings.map((entry) => entry.listing) });
    if (versionOf(draft.base) !== versionOf(product)) return showMerged(ctx, draft, product);
    showEditor(ctx, draft);
  };
  const productActions = {
    hide(ctx, product) {
      if (!product.listings.length) return back(ctx, `/admin/products/${product.slug}`, "This product is already hidden.");
      publish(ctx, `Hide ${product.name}`, (repo) => placeProduct(repo, product.slug, [], today()),
        { done: () => setSetting(db, `placements:${product.slug}`, JSON.stringify(product.listings)) });
    },
    show(ctx, product) {
      if (!mainImage(product)) return back(ctx, `/admin/products/${product.slug}`, "Add a photo and save before showing this product on the shop pages.");
      const usual = [`products-${product.category}`, product.category].filter((listing) => Object.hasOwn(LISTINGS, listing)).map((listing) => ({ listing, order: 0 }));
      const placements = JSON.parse(getSetting(db, `placements:${product.slug}`) || "null") ?? usual;
      if (!placements.length) return back(ctx, `/admin/products/${product.slug}`, "Tick where it should be listed, then save.");
      publish(ctx, `Show ${product.name}`, (repo) => placeProduct(repo, product.slug, placements, today()));
    },
    delete(ctx, product) {
      if (ctx.form.get("sure") !== "yes") throw new HttpError(400, "Tick the box to confirm the deletion.");
      publish(ctx, `Delete ${product.name}`, (repo) => {
        releaseProduct(repo, product.slug);
        return deleteProduct(repo, product.slug);
      }, {
        explain(message) {
          const pages = [...message.matchAll(/::error::(\S+): broken link (\S+)/g)].filter(([, , link]) => link.includes(`products/${product.slug}/`)).map(([, page]) => page);
          if (!pages.length) return null;
          const byHand = pages.some((page) => !page.startsWith("blog/"));
          return new HttpError(409, `Not deleted: ${[...new Set(pages)].join(", ")} still links to this product${byHand ? ", and that page is written by hand. Ask your developer to change it first." : ". Take the link out of that post first."}`);
        },
      });
    },
  };

  const sendPhoto = (ctx, bytes) => {
    if (!bytes) throw new HttpError(404, "There is no such photo.");
    send(ctx.res, 200, "image/webp", bytes, { "Cache-Control": "private, no-cache" });
  };
  const upload = async (ctx) => {
    const id = await photos.add(ctx.query.get("kind"), await readBytes(ctx.req, MAX_PHOTO));
    send(ctx.res, 201, "application/json", JSON.stringify({ id }));
  };

  const saveRoute = async (ctx, id, json) => {
    if (!publisher.get(Number(id))) throw new HttpError(404, "There is no such save.");
    await publisher.checkLive(Number(id));
    const job = publisher.get(Number(id));
    if (json) return send(ctx.res, 200, "application/json", JSON.stringify(saveState(job, seconds())));
    show(ctx, job.what, "/admin/saves", savePage({ job, now: seconds() }));
  };

  function find(method, path) {
    const fixed = guarded[`${method} ${path}`];
    if (fixed) return fixed;
    const product = /^\/admin\/products\/([a-z0-9-]{1,100})(?:\/(hide|show|delete))?$/.exec(path);
    if (product && product[2] && method === "POST") return (ctx) => productActions[product[2]](ctx, productOf(product[1]));
    if (product && !product[2] && (method === "GET" || method === "POST")) return (ctx) => productRoute(ctx, product[1]);
    const photo = /^\/admin\/(?:photos\/(product|box)|uploads)\/([a-z0-9-]{1,120})\.webp$/.exec(path);
    if (photo && method === "GET") return (ctx) => sendPhoto(ctx, photo[1] ? sitePhoto(config.repoDir, photo[1], photo[2]) : photos.preview(photo[2]));
    const picture = /^\/admin\/photos\/blog\/([a-z0-9-]{1,100})\/([\w-]{1,100})\.webp$/.exec(path);
    if (picture && method === "GET") return (ctx) => sendPhoto(ctx, postPhoto(config.repoDir, picture[1], picture[2]));
    const post = findPost(method, path);
    if (post) return post;
    const save = /^\/admin\/saves\/(\d{1,12})(\.json)?$/.exec(path);
    if (save && method === "GET") return (ctx) => saveRoute(ctx, save[1], Boolean(save[2]));
    return null;
  }

  async function route(req, res) {
    const method = req.method === "HEAD" ? "GET" : req.method;
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;

    if (path === "/api/collect") {
      if (method !== "POST") throw new HttpError(405, "Use POST.");
      return collect(req, res);
    }
    if (path === "/admin") return redirect(res, "/admin/");
    if (method === "GET" && ASSETS.has(path)) {
      const file = ASSETS.get(path);
      return send(res, 200, file.type, file.body, { "Cache-Control": "private, no-cache" });
    }

    const cookies = readCookies(req);
    const session = sessions.read(cookies[cookieName(config, "mc_session")]);
    const ctx = { req, res, query: url.searchParams, cookies, session, form: null };
    if (method === "POST") {
      const { origin } = req.headers;
      if (origin && origin !== config.origin) throw new HttpError(403, "That request came from another website.");
    }

    const openHandler = open[`${method} ${path}`];
    if (openHandler) return openHandler(ctx);
    if (!session) {
      if (method === "GET" && path.startsWith("/admin/") && !path.endsWith(".json")) return redirect(res, "/admin/login");
      throw new HttpError(401, "You have been signed out. Sign in again.");
    }
    // A photo is sent as it is, not as a form, so its CSRF token travels in a header.
    if (method === "POST" && path === "/admin/uploads") {
      if (!safeEqual(req.headers["x-csrf-token"] || "", session.csrf)) throw new HttpError(403, "This page was open too long. Reload it and try again.");
      return upload(ctx);
    }
    const handler = find(method, path);
    if (!handler) throw new HttpError(404, "There is nothing at this address.");
    if (method === "POST") {
      ctx.form = new URLSearchParams(await readBody(req, MAX_FORM));
      if (!safeEqual(ctx.form.get("_csrf") || "", session.csrf)) throw new HttpError(403, "This page was open too long. Go back, reload it and try again.");
    }
    return handler(ctx);
  }

  async function handle(req, res) {
    try {
      await route(req, res);
    } catch (error) {
      const known = error instanceof HttpError;
      // Never the query string: a callback address holds a one-time code.
      if (!known) log(`${req.method} ${String(req.url).split("?")[0]}: ${error.stack || error}`);
      if (res.headersSent) return res.destroy();
      const status = known ? error.status : 500;
      const message = known ? error.message : "Something went wrong on the server. Try again, and tell your developer if it keeps happening.";
      const extra = status === 413 ? { Connection: "close" } : {};
      if (/^\/(api\/|admin\/uploads|admin\/saves\/\d+\.json)/.test(req.url)) return send(res, status, "application/json", JSON.stringify({ error: message }), extra);
      const signedIn = Boolean(sessions.read(readCookies(req)[cookieName(config, "mc_session")]));
      sendHtml(res, errorPage({ status, message, signedIn }), status, extra);
    }
  }

  return { handle, publisher, sessions, site, tidy: () => tidyEvents(db, now(), limits) };
}
