import { html } from "../html.js";
import { markdown } from "../markdown.js";
import { imageFolder, STATUSES } from "../post-form.js";
import { DESCRIPTION_MAX, TITLE_MAX } from "../product-form.js";
import { clash, options, photo, rowList } from "./editor.js";
import { errorList, fields, requiredNote } from "./fields.js";
import { csrf, day, plural } from "./layout.js";

const LONG = { day: "numeric", month: "long", year: "numeric" };
const SHORT = { day: "numeric", month: "short", year: "numeric" };
const newestFirst = (a, b) => (b.published || "9999").localeCompare(a.published || "9999") || a.title.localeCompare(b.title);
/** Where the admin shows a picture from the site's files, which may not be on the public site yet. */
const viewOf = (address) => address.replace(/^\/assets\/images\/blog\//, "/admin/photos/blog/");

function dates({ status, published, updated }) {
  if (status !== "published") return published && `Dated ${day(published, SHORT)}`;
  return `Published ${day(published, SHORT)}${updated ? `, updated ${day(updated, SHORT)}` : ""}`;
}

export function postsPage({ posts }) {
  const broken = posts.filter((post) => post.error);
  const groups = [["Drafts", "draft"], ["Published", "published"]]
    .map(([label, status]) => [label, posts.filter((post) => !post.error && (post.status === "published") === (status === "published")).sort(newestFirst)]);
  return html`<div class="pagehead"><div><h1>Posts</h1><p>${plural(posts.length, "post")} in the blog${posts.length ? `, ${groups[1][1].length} published` : ""}</p></div>
    <p class="row"><a class="btn" href="/admin/posts/new">Write a post</a></p></div>
  ${broken.length > 0 && html`<div class="notice notice--bad" role="alert"><p>These posts cannot be read. Ask your developer to correct them.</p>
    <ul>${broken.map((post) => html`<li>content/posts/${post.slug}.md, ${post.error}</li>`)}</ul></div>`}
  ${posts.length === 0 && html`<p class="empty">There are no posts yet. The blog appears on the site when the first one is published.</p>`}
  ${groups.filter(([, list]) => list.length).map(([label, list]) => html`<section class="card"><h2>${label}</h2><ul class="posts">${list.map((post) => html`<li>
    <a class="posts__title" href="/admin/posts/${post.slug}">${post.title || post.slug}</a>
    ${dates(post) && html`<small>${dates(post)}</small>`}
    ${post.status === "published" && html`<a class="posts__live" href="/blog/${post.slug}/" target="_blank" rel="noopener" aria-label="See the page of ${post.title}">See its page</a>`}</li>`)}</ul></section>`)}`;
}

/** Ticks for a list of addresses. What is chosen but no longer exists is shown too, so that it can be unticked. */
function picker(f, { name, legend, choices, chosen, hint }) {
  const gone = chosen.filter((slug) => !choices.has(slug)).map((slug) => [slug, `${slug} (no longer exists)`]);
  const wrong = f.wrong(name).length > 0;
  return html`<details class="picker"${(chosen.length > 0 || wrong) && html` open`}><summary>${legend}<small data-chosen>${chosen.length ? ` ${chosen.length} chosen` : ""}</small></summary>
    ${hint && html`<p class="note">${hint}</p>`}
    <fieldset class="pages__list" tabindex="-1"${f.attrs(name)}><legend class="vh">${legend}</legend>${[...gone, ...choices].map(([slug, label]) => html`<label class="check"><input type="checkbox" name="${name}" value="${slug}"${chosen.includes(slug) && html` checked`}> <span>${label}</span></label>`)}</fieldset>${f.error(name)}</details>`;
}

const HELP = `## A heading
### A smaller heading

**bold** and *italic*

- a list
- of things

1. a numbered
2. list

[words of the link](https://example.com)
[one of our pages](/products/iphone/)

> a quote

| Model | Storage |
| --- | --- |
| iPhone 17 | 256GB |`;

export function postPage({ post: p, slug = p.slug, uploads = {}, isNew, base, was, conflicts = [], kept = [], version, wasPublic, session, posts, products, problems = [], notice }) {
  const f = fields(problems);
  const { input, area, select } = f;
  const hasCover = Boolean(uploads.cover || p.cover);
  const isLive = base?.status === "published";
  const person = p.author?.type === "person" ? p.author : {};
  const counted = (max, more = {}) => ({ extra: html`data-max="${max}" ${more.extra}`, count: html`<small data-count></small>`, ...more.options });
  const others = new Map(posts.filter((post) => !post.error && post.slug !== p.slug).sort(newestFirst).map((post) => [post.slug, `${post.title}${post.status === "published" ? "" : " (draft, not shown yet)"}`]));
  const date = html`type="date"`;
  const action = (verb, label, more = {}) => html`<form method="post" action="/admin/posts/${p.slug}/${verb}">${csrf(session)}<input type="hidden" name="version" value="${version}">${more.first}<button class="btn btn--quiet ${more.kind}">${label}</button></form>`;

  return html`<div class="pagehead"><div><h1>${isNew ? "Write a post" : base?.title || p.title}</h1>
      <p><a href="/admin/posts">All posts</a>${isLive && html` · <a href="/blog/${p.slug}/" target="_blank" rel="noopener">See its page</a>`}${!isNew && html` · ${isLive ? dates(base) : "Draft"}`}</p></div></div>
  ${notice && html`<p class="notice notice--editor">${notice}</p>`}
  ${errorList(problems, "notice--editor")}
  <form class="editor" method="post" action="/admin/posts/${isNew ? "new" : p.slug}" data-editor>${csrf(session)}
    ${base && html`<input type="hidden" name="base" value="${JSON.stringify(base)}">`}
    ${(conflicts.length > 0 || kept.length > 0) && clash(f, { what: "post", href: `/admin/posts/${p.slug}`, theirs: "Theirs, saved already", was, conflicts, kept })}
    ${requiredNote}

    <section class="card form"><h2>Post</h2>
      ${input("Title", "title", p.title, { need: true, hint: "The main heading of the page." })}
      ${isLive || wasPublic ? input("Page address", "slug", slug, { extra: html`readonly`, hint: `It cannot change, because the post ${isLive ? "is" : "has been"} on the site and people may have links to it.` })
        : input("Page address", "slug", slug, { need: true, extra: html`pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="100" autocapitalize="none" data-slug="title"`, hint: "The page will be at mobilecart.ph/blog/ followed by this. It cannot change once the post is published." })}
      ${area("Short answer", "summary", p.summary, 3, { need: true, hint: "One to three sentences that answer the title. Shown in a box at the top." })}
      ${area("Text", "body", p.body, 22, { need: true, extra: html`class="longtext"`, hint: "Start each part with a heading: ## and a space." })}
      <details class="picker"><summary>How to format the text</summary><pre>${HELP}</pre>
        <p class="note">HTML is not possible. A picture inside the text must already be in the site's files: ![what it shows](${imageFolder(p.slug || "page-address")}name.webp)</p></details>
    </section>

    <section class="card form"><h2>Cover photo</h2>
      <p class="note">Leave it out if you have none. A wide photo works best: other shapes are cut to 16:9 from the middle. A replaced photo can take an hour to show for people who saw the old one.</p>
      ${photo(f, { prefix: "cover", kind: "blog", image: p.cover?.image, view: p.cover && viewOf(p.cover.image), upload: uploads.cover, label: "cover photo", optional: true })}
      ${input(html`What the photo shows<span data-with-photo${!hasCover && html` hidden`}> <span class="req" aria-hidden="true">*</span></span>`, "cover_alt", p.cover?.alt, { hint: "Needed when there is a cover photo. For people who cannot see it, and for search engines." })}
    </section>

    <section class="card form"><h2>Search result</h2>
      ${input("Title", "seo_title", p.seo_title, counted(TITLE_MAX, { extra: html`data-or="title"`, options: { hint: "Leave empty to use the title of the post." } }))}
      ${area("Description", "description", p.description, 4, counted(DESCRIPTION_MAX, { options: { need: true } }))}
    </section>

    <section class="card form"><h2>Questions and answers</h2><p class="note">Optional. Shown under the text. Answers can have links, written as [words](https://…), but no other formatting.</p>
      ${rowList(f, { name: "faq", items: p.faq, add: "Add a question", row: (q, i) => html`${input("Question", "faq_q", q.q, { i, need: "row" })}${area("Answer", "faq_a", q.a, 3, { i, need: "row" })}` })}
    </section>

    <section class="card form"><h2>Related</h2>
      ${picker(f, { name: "related_products", legend: "Products", choices: new Map(products.map((product) => [product.slug, product.name])), chosen: p.related_products })}
      ${others.size + p.related_posts.length > 0 ? picker(f, { name: "related_posts", legend: "Posts", choices: others, chosen: p.related_posts }) : html`<p class="note">There are no other posts to link to yet.</p>`}
    </section>

    <section class="card form"><h2>Writer</h2>
      ${select("Written by", "author", options({ store: "The store, MobileCart PH", person: "A person" }, person.type ?? "store"), { extra: html`data-switch="author"` })}
      <div class="form" data-shown-for="author person">
        ${input("Name", "author_name", person.name, { need: "row" })}
        ${input("What they do", "author_role", person.role, { hint: "For example Store manager. Leave empty for none." })}
        ${input("Web page about them", "author_url", person.url, { hint: "Starts with https://. Leave empty for none." })}</div>
    </section>

    <section class="card form"><h2>Publishing</h2>
      ${select("Status", "status", options(STATUSES, p.status), { hint: "A draft is not shown on the site, but anyone can see its text and photos on GitHub. Keep secrets out of it." })}
      <div class="pair">${input("Published on", "published", p.published, { extra: date, hint: "Leave empty to use the day you publish it. A later date does not delay the post." })}
      ${input("Updated on", "updated", p.updated, { extra: date, hint: "Leave empty if it was not updated." })}</div>
      ${isLive && f.check("Mark as updated today", "mark_updated", "yes", false)}
    </section>

    <div class="savebar"><span data-dirty role="status">No changes yet</span><button class="btn">Save</button>
      <button class="btn btn--quiet" formaction="/admin/posts/preview" formtarget="_blank" formnovalidate data-aside>Preview<span class="vh"> in a new tab</span></button></div>
  </form>
  ${!isNew && html`<section class="card form"><h2>${isLive ? "Unpublish" : "Publish"} or delete</h2>
    <p>${isLive ? "Unpublishing takes the post off the site and keeps it here as a draft. Links to it in other posts become plain text; links from elsewhere stop working." : "Publishing puts the last saved version on the site."}</p>
    ${isLive ? action("unpublish", "Unpublish") : action("publish", "Publish")}
    ${action("delete", "Delete", { kind: "btn--danger", first: html`<label class="check"><input type="checkbox" name="sure" value="yes" required> <span>Delete “${base?.title || p.title}” and its photos.${isLive && " Links to it will stop working."}</span></label>` })}
  </section>`}`;
}

/** The post as it would look, near enough. Links open elsewhere, pictures come from the admin. */
export function previewPage({ post, uploads = {}, posts, products, problems }) {
  const image = (address, alt) => html`<img src="${viewOf(address)}" alt="${alt}">`;
  const cover = uploads.cover ? `/admin/uploads/${uploads.cover}.webp` : post.cover && viewOf(post.cover.image);
  const names = (list, all, name) => list.map((slug) => all.find((item) => item.slug === slug)).filter(Boolean).map((item) => html`<li>${item[name]}</li>`);
  const relatedProducts = names(post.related_products, products, "name");
  const relatedPosts = names(post.related_posts, posts.filter((other) => other.status === "published"), "title");
  return html`<div class="notice notice--editor"><p><b>Approximate preview.</b> The words and their order are right. Colours, letters and spacing on the site are different. Nothing has been saved; close this tab to go on editing.</p></div>
  ${problems.length > 0 && html`<div class="notice notice--bad notice--editor"><p>${plural(problems.length, "thing")} to fix before it can be saved:</p><ul>${problems.map(({ where, what }) => html`<li>${where}: ${what}</li>`)}</ul></div>`}
  <article class="card preview">
    <p class="note">Home › Blog › ${post.title}</p>
    <h1>${post.title || "(no title)"}</h1>
    <p class="note">By ${post.author?.type === "person" ? [post.author.name, post.author.role].filter(Boolean).join(", ") : "MobileCart PH"}${post.published && ` · ${day(post.published, LONG)}`}${post.updated && ` · Updated ${day(post.updated, LONG)}`}</p>
    ${post.summary && html`<p class="preview__summary">${post.summary}</p>`}
    ${cover && html`<img src="${cover}" alt="${post.cover?.alt}" width="1600" height="900">`}
    ${markdown(post.body, { image })}
    ${post.faq.length > 0 && html`<h2>Questions and answers</h2>${post.faq.map(({ q, a }) => html`<h3>${q}</h3>${markdown(a, { image })}`)}`}
    ${relatedProducts.length > 0 && html`<h2>Related products</h2><ul>${relatedProducts}</ul>`}
    ${relatedPosts.length > 0 && html`<h2>Related posts</h2><ul>${relatedPosts}</ul>`}
  </article>`;
}
