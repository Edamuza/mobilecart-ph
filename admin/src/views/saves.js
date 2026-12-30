import { html } from "../html.js";
import { when } from "./layout.js";

/** How a save is described to people, used by both the page and the live status check. */
export function saveState(job, nowSeconds) {
  const isDraft = JSON.parse(job.draft || "null")?.post?.status === "draft";
  const slow = job.status === "deploying" && nowSeconds - job.created_at > 20 * 60;
  const text = {
    queued: "Waiting for another save to finish",
    running: `${job.step || "Working"}…`,
    deploying: isDraft ? "Saved as a draft. It is not shown on the site." : slow ? "Saved, but not on the site after 20 minutes. Check the run on GitHub Actions." : "Saved. It should be on the site in about 5 minutes.",
    unsure: "The connection to GitHub broke while saving. Checking whether the change arrived…",
    live: isDraft ? "Saved as a draft" : "On the site",
    unchanged: "Nothing had changed, so there was nothing to publish",
    failed: "Not saved. The site is unchanged.",
  }[job.status];
  return { status: job.status, text, finished: ["live", "unchanged", "failed"].includes(job.status) };
}

/** Where to go on from a save: the product, post or reviews it was about. */
function nextLinks(job) {
  const draft = JSON.parse(job.draft || "null");
  if (!draft) return html`<a class="btn btn--quiet" href="/admin/reviews">Reviews</a> <a class="btn btn--quiet" href="/admin/products">Products</a> <a class="btn btn--quiet" href="/admin/posts">Posts</a>`;
  const [section, slug, name] = draft.post ? ["posts", draft.slug, draft.post.title] : ["products", draft.product.slug, draft.product.name];
  if (job.status === "failed") return html`<a class="btn" href="/admin/${section}/${draft.isNew ? "new" : (draft.post ?? draft.product).slug}?draft=${job.id}">Open my changes again</a>`;
  return html`<a class="btn btn--quiet" href="/admin/${section}/${slug}">Back to ${name}</a>`;
}

export function savePage({ job, now }) {
  const state = saveState(job, now);
  return html`<div class="pagehead"><div><h1>${job.what}</h1><p>${when(job.created_at)}, by ${job.email}</p></div></div>
  <section class="card" data-save="${state.finished ? "" : `/admin/saves/${job.id}.json`}">
    <p class="state state--${job.status}" role="status" data-save-text>${state.text}</p>
    ${job.error && html`<pre>${job.error}</pre>`}
    ${job.sha && html`<p class="note">Commit ${job.sha.slice(0, 7)}</p>`}
  </section>
  <p class="row">${nextLinks(job)} <a class="btn btn--quiet" href="/admin/saves">All saves</a></p>`;
}

export function savesPage({ jobs, now }) {
  return html`<div class="pagehead"><div><h1>Saves</h1><p>The last 30 changes sent to the site</p></div></div>
  ${jobs.length ? html`<ul class="card plainlist">${jobs.map((job) => html`<li><a href="/admin/saves/${job.id}">${job.what}</a> <small>${when(job.created_at)}, ${job.email}</small><br><span class="state state--${job.status}">${saveState(job, now).text}</span></li>`)}</ul>`
  : html`<p class="empty">Nothing has been saved from the admin yet.</p>`}`;
}
