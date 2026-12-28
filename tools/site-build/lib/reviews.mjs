// The Google reviews on the product pages and in the block on the About page.
import { escapeAttr, fillTemplate } from "./html.mjs";
import * as fragments from "../templates/fragments.mjs";

/** Where a review can be read. Google is the sections' own source, so it gets no label. */
const LABELS = { google: null, facebook: "Facebook", web: "Web" };
/** The sites the admin's "add by link" form accepts (LINK_HOSTS in admin/src/reviews.js). */
const HOSTS = {
  google: /^((www|maps|search)\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$|^maps\.app\.goo\.gl$|^goo\.gl$|^g\.co$|^share\.google$/,
  facebook: /^((www|m|web|l)\.)?facebook\.com$|^fb\.(com|me)$/,
};

const monthLabel = (date) => {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
};

/** Pages show "Chuck P.", not the reviewer's full name. Nicknames ("gnocchi b33") stay as they are. */
export function publicName(author) {
  const [, first, last] = /^(.*\S)\s+(\p{Lu})[\p{Ll}'’-]\S*$/u.exec(author.trim()) ?? [];
  return first ? `${first} ${last}.` : author.trim();
}

const verdict = ({ rating, recommends }) =>
  rating ? { stars: rating } : { text: recommends ? "Recommends MobileCart PH" : "Does not recommend MobileCart PH" };

/** "google", "facebook" or "web". A review added by link is from the site it links to. */
export function platformOf({ source, source_url: url }) {
  if (source !== "link") return source;
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  return Object.keys(HOSTS).find((platform) => HOSTS[platform].test(host)) ?? "web";
}

/** Visible reviews for a page, by product slug or review page name: those pinned to it first, then by order. */
export function reviewsFor(page, reviews, limit) {
  const pinned = (review) => review.pages.includes(page);
  return reviews
    .filter((review) => !review.hidden && (pinned(review) || review.pages.includes("*")))
    .sort((a, b) => pinned(b) - pinned(a) || (a.order ?? 0) - (b.order ?? 0))
    .slice(0, limit);
}

const summarySlots = ({ rating, count, as_of: asOf, read_url: readUrl }) => ({
  rating_fixed: rating.toFixed(1),
  count,
  as_of: monthLabel(asOf),
  read_url: escapeAttr(readUrl),
});

function track(shown, attributes) {
  const allGoogle = shown.every((review) => platformOf(review) === "google");
  return fragments.reviewTrack(allGoogle ? "Google reviews of MobileCart PH" : "Reviews of MobileCart PH", shown.map((review) => ({
    author: publicName(review.author),
    month: review.date.slice(0, 7),
    monthLabel: monthLabel(review.date),
    verdict: verdict(review),
    source: LABELS[platformOf(review)] ?? null,
    text: review.text,
  })), attributes);
}

/** The reviews section of a product page. */
export function renderReviews(slug, { summary, reviews }, { show, limit }, template) {
  if (!show) return "";
  return fillTemplate(template, {
    ...summarySlots(summary),
    rating: summary.rating,
    stars: fragments.stars(Math.round(summary.rating)),
    write_url: escapeAttr(summary.write_url),
    track: track(reviewsFor(slug, reviews, limit)),
  });
}

/** What goes between the reviews markers of a hand-written page. */
export const renderReviewsBlock = (page, { summary, reviews }, { limit }, template) =>
  fillTemplate(template, { ...summarySlots(summary), track: track(reviewsFor(page, reviews, limit), fragments.staggeredReveal) });
