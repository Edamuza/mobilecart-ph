import { getSetting, setSetting } from "./db.js";
import { HttpError } from "./http.js";
import { idFrom, isOnSite, MAX_TEXT, shortName } from "./reviews.js";

export const GBP_SCOPE = "https://www.googleapis.com/auth/business.manage";
// The last Graph version that still answers /ratings; see "Facebook" in README.md.
export const GRAPH_VERSION = "v21.0";
const GOOGLE_PAGES = 40; // 50 reviews each
const FACEBOOK_PAGES = 40; // 25 each
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

async function getJson(fetch, url, token) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
}

/** Google adds a machine translation to some reviews. Keep only what the customer wrote. */
export function originalText(comment) {
  const text = String(comment || "").trim();
  const original = /\(Original\)\s*([\s\S]+)$/.exec(text);
  if (text.startsWith("(Translated by Google)") && original) return original[1].trim();
  return text.split(/\n+\(Translated by Google\)/)[0].trim();
}

export function mapGoogleReview(raw, sourceUrl) {
  const text = originalText(raw.comment);
  // An enum in v4, a plain number in the v1alpha Reviews API that will replace it.
  const rating = STARS[raw.starRating] ?? (Number.isInteger(raw.starRating) ? raw.starRating : null);
  const key = raw.reviewId || raw.name;
  if (!key || !text || text.length > MAX_TEXT || !(rating >= 1 && rating <= 5) || !/^\d{4}-\d{2}-\d{2}T/.test(raw.createTime || "")) return null;
  return {
    id: idFrom("google", key),
    source: "google",
    author: raw.reviewer?.isAnonymous || !raw.reviewer?.displayName ? "Google user" : shortName(raw.reviewer.displayName),
    rating,
    recommends: null,
    date: raw.createTime.slice(0, 10),
    text,
    source_url: sourceUrl, // the API gives no public link to a single review
    hidden: false, order: 0, pages: ["*"],
  };
}

export function mapFacebookReview(raw, sourceUrl) {
  const text = String(raw.review_text || "").trim();
  const rating = Number.isInteger(raw.rating) && raw.rating >= 1 && raw.rating <= 5 ? raw.rating : null;
  const recommends = { positive: true, negative: false }[String(raw.recommendation_type || "").toLowerCase()] ?? null;
  if (!text || text.length > MAX_TEXT || (rating === null && recommends === null) || !/^\d{4}-\d{2}-\d{2}T/.test(raw.created_time || "")) return null;
  return {
    id: idFrom("facebook", raw.open_graph_story?.id || `${raw.created_time}\n${text}`),
    source: "facebook",
    author: raw.reviewer?.name ? shortName(raw.reviewer.name) : "Facebook user",
    rating,
    recommends,
    date: raw.created_time.slice(0, 10),
    text,
    source_url: sourceUrl,
    hidden: false, order: 0, pages: ["*"],
  };
}

export function createQueue(db, now = Date.now) {
  const parse = (row) => JSON.parse(row.review);
  return {
    /** Adds only reviews never seen before, so a rejected one does not come back. */
    add(reviews, onSite) {
      const insert = db.prepare("INSERT OR IGNORE INTO review_queue (id, review, imported_at) VALUES (?, ?, ?)");
      let added = 0;
      for (const review of reviews) {
        if (!isOnSite(onSite, review)) added += Number(insert.run(review.id, JSON.stringify(review), Math.floor(now() / 1000)).changes);
      }
      return added;
    },
    pending: (onSite) => db.prepare("SELECT review FROM review_queue WHERE status = 'pending'").all()
      .map(parse).filter((review) => !isOnSite(onSite, review)).sort((a, b) => b.date.localeCompare(a.date)),
    get(ids) {
      const find = db.prepare("SELECT review FROM review_queue WHERE id = ? AND status = 'pending'");
      return ids.map((id) => find.get(id)).filter(Boolean).map(parse);
    },
    decide(ids, status, email) {
      const update = db.prepare("UPDATE review_queue SET status = ?, decided_by = ? WHERE id = ? AND status = 'pending'");
      for (const id of ids) update.run(status, email, id);
    },
  };
}

/** The Google Business Profile connection: the owner signs in once and the refresh token is kept, encrypted, in SQLite. */
export function createGoogleReviews({ config, db, google, vault, fetch = globalThis.fetch }) {
  const sealed = () => getSetting(db, "gbp_refresh_token");

  async function accessToken() {
    const refreshToken = sealed() && vault.unseal(sealed());
    if (!refreshToken) throw new HttpError(400, "Connect the Google Business Profile first.");
    try {
      return await google.accessToken(refreshToken);
    } catch (error) {
      if (error.code !== "invalid_grant") throw error;
      setSetting(db, "gbp_refresh_token", null);
      throw new HttpError(400, "Google ended the connection. Connect the Business Profile again. If this happens every week, publish the OAuth app (see the README).");
    }
  }

  function explain({ status }) {
    if (status === 429 || status === 403) return "Google has not approved this project for the Business Profile API, or this account does not manage the store. See the README for how to request access.";
    if (status === 404) return "Google could not find that business. Check GBP_ACCOUNT_ID and GBP_LOCATION_ID.";
    return `Google could not send the reviews (error ${status}). Try again later.`;
  }

  return {
    connected: () => Boolean(sealed()),
    ready: () => Boolean(config.gbpAccountId && config.gbpLocationId),
    connect(tokens) {
      if (!String(tokens.scope || "").split(" ").includes(GBP_SCOPE)) throw new HttpError(400, "Google did not grant access to the Business Profile. Connect again and leave the permission ticked.");
      if (!tokens.refresh_token) throw new HttpError(502, "Google did not send a lasting permission. Try connecting again.");
      setSetting(db, "gbp_refresh_token", vault.seal(tokens.refresh_token));
    },
    async disconnect() {
      const token = sealed() && vault.unseal(sealed());
      setSetting(db, "gbp_refresh_token", null);
      if (token) await google.revoke(token).catch(() => {}); // already forgotten here, which is what matters
    },

    /** Every written review, plus the live rating and total for the site's summary line. */
    async fetchReviews(sourceUrl) {
      if (!this.ready()) throw new HttpError(400, "Set GBP_ACCOUNT_ID and GBP_LOCATION_ID on the server first.");
      const token = await accessToken();
      const reviews = [];
      let skipped = 0;
      let pageToken = "";
      let summary = null;
      for (let page = 0; page < GOOGLE_PAGES; page++) {
        const url = new URL(`https://mybusiness.googleapis.com/v4/accounts/${config.gbpAccountId}/locations/${config.gbpLocationId}/reviews`);
        url.searchParams.set("pageSize", "50");
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const res = await getJson(fetch, url, token);
        if (!res.ok) throw new HttpError(502, explain(res));
        for (const raw of res.body.reviews || []) {
          const review = mapGoogleReview(raw, sourceUrl);
          if (review) reviews.push(review); else skipped += 1;
        }
        if (!summary && res.body.averageRating >= 1 && Number.isInteger(res.body.totalReviewCount)) {
          summary = { rating: Math.round(res.body.averageRating * 10) / 10, count: res.body.totalReviewCount };
        }
        pageToken = res.body.nextPageToken;
        if (!pageToken) break;
      }
      return { reviews, skipped, summary };
    },

    /** Lists the numbers to put in GBP_ACCOUNT_ID and GBP_LOCATION_ID. */
    async findIds() {
      const token = await accessToken();
      const accounts = await getJson(fetch, "https://mybusinessaccountmanagement.googleapis.com/v1/accounts", token);
      if (!accounts.ok) throw new HttpError(502, explain(accounts));
      const found = [];
      for (const account of (accounts.body.accounts || []).slice(0, 10)) {
        const id = /^accounts\/(\d+)$/.exec(account.name)?.[1];
        if (!id) continue;
        const places = await getJson(fetch, `https://mybusinessbusinessinformation.googleapis.com/v1/accounts/${id}/locations?readMask=name,title&pageSize=100`, token);
        for (const place of places.body.locations || []) found.push(`${place.title}: GBP_ACCOUNT_ID=${id}, GBP_LOCATION_ID=${String(place.name).replace("locations/", "")}`);
      }
      return found;
    },
  };
}

export function createFacebookReviews({ config, fetch = globalThis.fetch }) {
  return {
    ready: () => Boolean(config.fbPageId && config.fbPageToken),
    async fetchReviews() {
      if (!this.ready()) throw new HttpError(400, "Set FB_PAGE_ID and FB_PAGE_TOKEN on the server first.");
      const sourceUrl = `https://www.facebook.com/${config.fbPageId}/reviews`;
      const reviews = [];
      let skipped = 0;
      let after = "";
      for (let page = 0; page < FACEBOOK_PAGES; page++) {
        const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${config.fbPageId}/ratings`);
        url.searchParams.set("fields", "created_time,recommendation_type,review_text,rating,reviewer{name},open_graph_story{id}");
        url.searchParams.set("limit", "25");
        if (after) url.searchParams.set("after", after);
        const res = await getJson(fetch, url, config.fbPageToken);
        if (!res.ok || res.body.error) {
          const code = res.body.error?.code;
          if (code === 12) throw new HttpError(502, "Facebook has switched off review access for apps. Add Facebook reviews with their link instead.");
          if (code === 190) throw new HttpError(502, "The Facebook page token expired. Create a new one (see the README).");
          throw new HttpError(502, `Facebook could not send the reviews (error ${Number(code) || res.status}). Check the page token's permissions.`);
        }
        for (const raw of res.body.data || []) {
          const review = mapFacebookReview(raw, sourceUrl);
          if (review) reviews.push(review); else skipped += 1;
        }
        // The "next" address contains the token, so only its cursor is used.
        after = res.body.paging?.next ? res.body.paging.cursors?.after : "";
        if (!after) break;
      }
      return { reviews, skipped, summary: null };
    },
  };
}
