import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FormError, HttpError } from "./http.js";
import { SLUG } from "./site.js";

const FILE = "data/reviews.json";
const ID = /^[a-z0-9-]{3,80}$/;
const LINK_HOSTS = {
  google: /^((www|maps|search)\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$|^maps\.app\.goo\.gl$|^goo\.gl$|^g\.co$|^share\.google$/,
  facebook: /^((www|m|web|l)\.)?facebook\.com$|^fb\.(com|me)$/,
};
const SOURCE_NAMES = { google: "Google", facebook: "Facebook" };
export const MAX_TEXT = 5000;

const hash = (text) => createHash("sha256").update(text).digest("hex");
export const idFrom = (source, text) => `${source}-${hash(text).slice(0, 20)}`;
/** The same words from the same person, however the spaces fall. */
const sameText = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** Surname to an initial, as the site already shows customers ("Chuck Palomares" -> "Chuck P."). */
export function shortName(name) {
  const words = name.trim().split(/\s+/);
  const last = words[words.length - 1];
  return words.length > 1 && /^\p{Lu}/u.test(last) ? `${words.slice(0, -1).join(" ")} ${[...last][0]}.` : words.join(" ");
}

export function checkReviews(data) {
  const bad = (why) => { throw new Error(`${FILE}: ${why}`); };
  if (!data || !Array.isArray(data.reviews) || typeof data.summary !== "object") bad("needs a summary and a list of reviews");
  const ids = new Set();
  for (const r of data.reviews) {
    if (!ID.test(r.id || "") || ids.has(r.id)) bad(`bad or repeated id ${JSON.stringify(r.id)}`);
    ids.add(r.id);
    if (!["google", "facebook", "link"].includes(r.source)) bad(`${r.id} has an unknown source`);
    if (r.platform !== undefined && !Object.hasOwn(LINK_HOSTS, r.platform)) bad(`${r.id} has an unknown platform`);
    if (typeof r.author !== "string" || !r.author || typeof r.text !== "string" || !r.text) bad(`${r.id} needs an author and text`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) bad(`${r.id} has a bad date`);
    if (r.rating !== null && !(Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5)) bad(`${r.id} has a bad rating`);
    if (r.rating === null && typeof r.recommends !== "boolean") bad(`${r.id} needs a rating or a recommendation`);
    if (typeof r.hidden !== "boolean" || !Number.isInteger(r.order)) bad(`${r.id} needs hidden and order`);
    if (!Array.isArray(r.pages) || !r.pages.every((p) => p === "*" || SLUG.test(p))) bad(`${r.id} has bad pages`);
  }
  return data;
}

/** The reviews in site order, with a version that changes whenever the file does. */
export function readReviews(repoDir) {
  const text = readFileSync(path.join(repoDir, FILE), "utf8");
  const data = checkReviews(JSON.parse(text));
  data.reviews.sort((a, b) => a.order - b.order);
  return { data, version: hash(text).slice(0, 16) };
}

function write(repoDir, data) {
  data.reviews.forEach((review, i) => { review.order = i + 1; });
  checkReviews(data);
  writeFileSync(path.join(repoDir, FILE), `${JSON.stringify(data, null, 2)}\n`);
}

/** Applies hide, order and page choices. Never touches a review's words, author, date or rating. */
export function arrangeReviews(repoDir, { version, order, visible, pages }) {
  const current = readReviews(repoDir);
  if (current.version !== version) {
    throw new HttpError(409, "The reviews changed after you opened this page, so nothing was saved. Reload the page and make your changes again.");
  }
  const byId = new Map(current.data.reviews.map((r) => [r.id, r]));
  if (order.length !== byId.size || new Set(order).size !== byId.size || !order.every((id) => byId.has(id))) {
    throw new HttpError(400, "The list of reviews was incomplete. Reload the page and try again.");
  }
  current.data.reviews = order.map((id) => ({ ...byId.get(id), hidden: !visible.has(id), pages: pages.get(id) }));
  write(repoDir, current.data);
}

export const isOnSite = (data, review) =>
  data.reviews.some((r) => r.id === review.id || sameText(r.text) === sameText(review.text));

/** Puts new reviews first. Anything already on the site is skipped; returns how many were added. */
export function addReviews(repoDir, reviews) {
  const { data } = readReviews(repoDir);
  const fresh = [];
  for (const review of reviews) {
    if (!isOnSite(data, review) && !isOnSite({ reviews: fresh }, review)) fresh.push({ ...review, hidden: false, order: 0 });
  }
  data.reviews.unshift(...fresh);
  write(repoDir, data);
  return fresh.length;
}

export function setGoogleSummary(repoDir, { rating, count, asOf }) {
  const { data } = readReviews(repoDir);
  Object.assign(data.summary, { rating, count, as_of: asOf });
  write(repoDir, data);
}

/** For a deleted product: reviews shown only on its page are hidden, not moved to every page. */
export function releasePage(repoDir, slug) {
  const { data } = readReviews(repoDir);
  if (!data.reviews.some((r) => r.pages.includes(slug))) return;
  for (const review of data.reviews.filter((r) => r.pages.includes(slug))) {
    review.pages = review.pages.filter((page) => page !== slug);
    if (!review.pages.length) Object.assign(review, { pages: ["*"], hidden: true });
  }
  write(repoDir, data);
}

export function checkPages(values, places) {
  const pages = [...new Set(values)];
  if (!pages.length) throw new HttpError(400, "Choose at least one page for each review. To take a review off the site, hide it.");
  if (pages.includes("*")) return ["*"];
  if (!pages.every((slug) => places.has(slug))) throw new HttpError(400, "One of the chosen pages does not exist.");
  return pages;
}

/** Checks the "add by link" form. The words must be real, so a link to the original is required. Throws a FormError with everything that is wrong. */
export function reviewFromLink(form, places, today) {
  const text = (form.get("text") || "").replace(/\r\n/g, "\n").trim();
  const author = (form.get("author") || "").replace(/\s+/g, " ").trim();
  const date = form.get("date") || "";
  const platform = form.get("platform");
  const problems = [];
  const say = (field, where, what) => problems.push({ field, where, what });

  const known = Object.hasOwn(LINK_HOSTS, platform);
  if (!known) say("platform", "Where is it", "choose Google or Facebook");
  const url = URL.parse((form.get("source_url") || "").trim());
  if (!url) say("source_url", "Link to the review", "paste the full link, starting with https://");
  else if (url.protocol !== "https:" || url.username || url.port || url.href.length > 1000 || (known && !LINK_HOSTS[platform].test(url.hostname))) {
    say("source_url", "Link to the review", `this is not a ${known ? SOURCE_NAMES[platform] : "Google or Facebook"} link. Open the review, use its Share button, and paste that link`);
  } else if (url.pathname === "/" && !url.search) say("source_url", "Link to the review", "this opens a home page. Paste the link to the review itself");
  if (!author || author.length > 80) say("author", "Reviewer's name", "enter the name as shown on the review, up to 80 characters");
  const day = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(+day) || day.toISOString().slice(0, 10) !== date || date > today || date < "2010-01-01") {
    say("date", "Date written", "enter the day the review was written");
  }
  const score = form.get("score") || "";
  const rating = /^[1-5]$/.test(score) ? Number(score) : null;
  const recommends = score === "yes" ? true : score === "no" ? false : null;
  if (rating === null && recommends === null) say("score", "Rating", "choose what the customer gave");
  else if (platform === "google" && rating === null) say("score", "Rating", "Google reviews have stars, so choose how many");
  if (!text || text.length > MAX_TEXT) say("text", "The review", `paste its words, up to ${MAX_TEXT} characters`);
  let pages;
  try { pages = checkPages(form.getAll("pages"), places); } catch (error) { say("pages", "Shown on", error.message); }
  if (form.get("genuine") !== "yes") say("genuine", "Confirmation", "confirm that the words are copied exactly from the review");
  if (problems.length) throw new FormError(problems);

  return {
    id: idFrom("link", `${url.href}\n${author}\n${date}`),
    source: "link", platform, author, rating, recommends, date, text,
    source_url: url.href,
    hidden: false, order: 0,
    pages,
  };
}
