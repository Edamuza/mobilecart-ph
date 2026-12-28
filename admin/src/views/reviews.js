import { html } from "../html.js";
import { errorList, fields, requiredNote } from "./fields.js";
import { csrf, day, plural } from "./layout.js";

const SOURCE = { google: "Google", facebook: "Facebook" };
const sourceName = (r) => SOURCE[r.platform ?? r.source] ?? "Added by link";
const longDate = (iso) => day(iso, { day: "numeric", month: "short", year: "numeric" });

const score = (r) => (r.rating !== null
  ? html`<span class="stars" role="img" aria-label="${r.rating} out of 5 stars">${"★".repeat(r.rating)}<i>${"★".repeat(5 - r.rating)}</i></span>`
  : html`<span class="stars">${r.recommends ? "Recommends" : "Does not recommend"}</span>`);

const quote = (r) => html`<header><b>${r.author}</b> ${score(r)}
    <small>${longDate(r.date)} · ${r.source_url ? html`<a href="${r.source_url}" target="_blank" rel="noopener noreferrer">${sourceName(r)}</a>` : sourceName(r)}</small></header>
  <blockquote>${r.text}</blockquote>`;

function pagePicker(name, chosen, places, f) {
  const every = chosen.includes("*");
  return html`<details class="pages"${f?.wrong(name).length > 0 && html` open`}><summary>Shown on: <span data-pages-label>${every ? "all pages with reviews" : plural(chosen.length, "page")}</span></summary>
    <fieldset${f?.attrs(name)} tabindex="-1"><legend class="vh">Pages</legend>
      <label class="check"><input type="checkbox" name="${name}" value="*"${every ? html` checked` : ""} data-every> All pages with reviews</label>
      <div class="pages__list">${[...places].map(([slug, title]) => html`<label class="check"><input type="checkbox" name="${name}" value="${slug}"${chosen.includes(slug) ? html` checked` : ""}> ${title}</label>`)}</div>
    </fieldset>${f?.error(name)}</details>`;
}

const tabs = (current, waiting) => html`<nav class="ranges" aria-label="Reviews">
  <a href="/admin/reviews"${current === "site" ? html` aria-current="true"` : ""}>On the site</a>
  <a href="/admin/reviews/import"${current === "import" ? html` aria-current="true"` : ""}>Import${waiting ? ` (${waiting})` : ""}</a>
  <a href="/admin/reviews/add"${current === "add" ? html` aria-current="true"` : ""}>Add by link</a></nav>`;

export function reviewsPage({ data, version, places, session, waiting, latest }) {
  const s = data.summary;
  const outdated = latest && (latest.count !== s.count || latest.rating !== s.rating);
  const shown = data.reviews.filter((r) => !r.hidden).length;
  return html`<div class="pagehead"><div><h1>Reviews</h1><p>${shown} shown, ${data.reviews.length - shown} hidden. The site says ${Number(s.rating).toFixed(1)} from ${s.count} Google reviews.</p></div>${tabs("site", waiting)}</div>
  ${outdated && html`<form class="notice notice--row" method="post" action="/admin/reviews/summary">${csrf(session)}
    <span>Google now says ${latest.rating.toFixed(1)} from ${latest.count} reviews.</span><button class="btn btn--quiet">Update the site</button></form>`}
  <form method="post" action="/admin/reviews/save" data-arrange>${csrf(session)}
    <input type="hidden" name="version" value="${version}">
    <p class="note">The top review shows first. A review's words cannot be changed here.</p>
    <ol class="reviews" data-list>${data.reviews.map((r) => html`<li class="card review" data-hidden="${r.hidden ? "yes" : "no"}">
      <input type="hidden" name="order" value="${r.id}">
      ${quote(r)}
      <div class="review__tools">
        <label class="switch"><input type="checkbox" name="visible" value="${r.id}"${r.hidden ? "" : html` checked`}> Show on the site</label>
        <span class="moves"><button type="button" class="btn btn--quiet" data-move="-1" aria-label="Move ${r.author}'s review up">↑</button><button type="button" class="btn btn--quiet" data-move="1" aria-label="Move ${r.author}'s review down">↓</button></span>
        ${pagePicker(`pages:${r.id}`, r.pages, places)}
      </div></li>`)}</ol>
    <div class="savebar"><span data-dirty role="status">No changes yet</span><button class="btn">Save and publish</button></div>
  </form>`;
}

export function importPage({ session, waiting, google, facebook }) {
  return html`<div class="pagehead"><div><h1>Import reviews</h1><p>Imported reviews wait here. Nothing goes on the site until you approve it.</p></div>${tabs("import", waiting.length)}</div>
  <div class="grid2">
    <section class="card"><h2>Google</h2>
      ${!google.configured ? html`<p>Google sign-in is not set up on this server.</p>`
        : !google.connected ? html`<p>Sign in once with the Google account that manages the store's Business Profile.</p>
          <form method="post" action="/admin/connect/google">${csrf(session)}<button class="btn">Connect Business Profile</button></form>`
        : html`<p>Connected.${!google.ready && " The server still needs the account and location numbers."}</p>
          <div class="row">${google.ready
            ? html`<form method="post" action="/admin/reviews/import/google">${csrf(session)}<button class="btn">Get new reviews</button></form>`
            : html`<form method="post" action="/admin/connect/google/ids">${csrf(session)}<button class="btn">Look up the numbers</button></form>`}
          <form method="post" action="/admin/connect/google/disconnect">${csrf(session)}<button class="btn btn--quiet">Disconnect</button></form></div>`}
      <p class="note">Google must approve the store's project for this first. The README explains how to ask.</p>
    </section>
    <section class="card"><h2>Facebook</h2>
      ${facebook.ready ? html`<form method="post" action="/admin/reviews/import/facebook">${csrf(session)}<button class="btn">Get new reviews</button></form>` : html`<p>No Facebook page token is set on this server.</p>`}
      <p class="note">Meta is closing app access to page reviews, so expect this to stop working on 21 January 2027. After that, <a href="/admin/reviews/add">add Facebook reviews by link</a>.</p>
    </section>
  </div>
  <section><h2>Waiting for you</h2>
  ${waiting.length ? html`<form method="post" action="/admin/reviews/queue">${csrf(session)}
    <ol class="reviews">${waiting.map((r) => html`<li class="card review">${quote(r)}
      <label class="switch"><input type="checkbox" name="id" value="${r.id}"> Select</label></li>`)}</ol>
    <div class="savebar"><button class="btn btn--quiet" name="decision" value="reject">Reject selected</button><button class="btn" name="decision" value="approve">Approve and publish selected</button></div>
  </form>` : html`<p class="empty">No reviews are waiting.</p>`}</section>`;
}

export function addPage({ session, places, waiting, today, form, problems = [] }) {
  const f = fields(problems);
  const value = (name) => form?.get(name) || "";
  const option = (name, v, label) => html`<option value="${v}"${value(name) === v ? html` selected` : ""}>${label}</option>`;
  const chosen = form ? form.getAll("pages") : ["*"];
  const need = true;
  return html`<div class="pagehead"><div><h1>Add a review by link</h1><p>For a real review that is already public on Google or Facebook.</p></div>${tabs("add", waiting)}</div>
  ${errorList(problems, "notice--form")}
  <form class="card form" method="post" action="/admin/reviews/add">${csrf(session)}
    ${requiredNote}
    ${f.select("Where is it?", "platform", html`<option value="">Choose</option>${option("platform", "google", "Google")}${option("platform", "facebook", "Facebook")}`, { need })}
    ${f.input("Link to the review", "source_url", value("source_url"), { need, extra: html`type="url" maxlength="1000" placeholder="https://"` })}
    ${f.input("Reviewer's name", "author", value("author"), { need, extra: html`maxlength="80"`, hint: "The site shows a last initial, for example Ana R." })}
    ${f.input("Date written", "date", value("date"), { need, extra: html`type="date" min="2010-01-01" max="${today}"` })}
    ${f.select("Rating", "score", html`<option value="">Choose</option>${[5, 4, 3, 2, 1].map((n) => option("score", String(n), plural(n, "star")))}${option("score", "yes", "Facebook: recommends")}${option("score", "no", "Facebook: does not recommend")}`, { need })}
    ${f.area("The review, word for word", "text", value("text"), 7, { need, extra: html`maxlength="5000"`, hint: "The words cannot be edited after this." })}
    ${pagePicker("pages", chosen, places, f)}
    ${f.check("I copied these words exactly from the review at this link", "genuine", "yes", false, { need, extra: html`required` })}
    <button class="btn">Add and publish</button>
  </form>`;
}
