/** The sites the admin's "add by link" form accepts (LINK_HOSTS in admin/src/reviews.js). */
const HOSTS = {
  google: /^((www|maps|search)\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$|^maps\.app\.goo\.gl$|^goo\.gl$|^g\.co$|^share\.google$/,
  facebook: /^((www|m|web|l)\.)?facebook\.com$|^fb\.(com|me)$/,
};

export const monthLabel = (date) => {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
};

/** Pages show "Chuck P.", not the reviewer's full name. Nicknames ("gnocchi b33") stay as they are. */
export function publicName(author) {
  const [, first, last] = /^(.*\S)\s+(\p{Lu})[\p{Ll}'’-]\S*$/u.exec(author.trim()) ?? [];
  return first ? `${first} ${last}.` : author.trim();
}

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

export const stars = (count) => "★".repeat(count) + "☆".repeat(5 - count);
