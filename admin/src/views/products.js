import { mainImage } from "../../../tools/site-build/lib/product-model.mjs";
import { html } from "../html.js";
import { DESCRIPTION_MAX, TITLE_MAX, toField } from "../product-form.js";
import { CATEGORIES, LISTINGS, STATUSES } from "../products.js";
import { errorList, fields, requiredNote } from "./fields.js";
import { csrf, plural } from "./layout.js";

const thumb = (base, kind = "product") => (base ? html`<img src="/admin/photos/${kind}/${base}.webp" alt="" loading="lazy" width="56" height="56">` : html`<span class="nophoto">No photo</span>`);
const options = (choices, value) => Object.entries(choices).map(([key, label]) => html`<option value="${key}"${key === value ? html` selected` : ""}>${label}</option>`);

export function productsPage({ products }) {
  const groups = Object.entries(CATEGORIES).map(([key, label]) => [label, products.filter((p) => p.category === key)]).filter(([, list]) => list.length);
  return html`<div class="pagehead"><div><h1>Products</h1><p>${plural(products.length, "product")}</p></div>
    <p class="row"><a class="btn btn--quiet" href="/admin/products/order">Order on the shop pages</a> <a class="btn" href="/admin/products/new">Add a product</a></p></div>
  ${groups.map(([label, list]) => html`<section class="card"><h2>${label}</h2><ul class="products">${list.map((p) => html`<li><a class="product" href="/admin/products/${p.slug}">${thumb(mainImage(p))}
    <span><b>${p.name}</b> <small>${STATUSES[p.status]}${p.listings.length ? "" : ", hidden from the shop pages"}</small></span></a></li>`)}</ul></section>`)}`;
}

/* ---------- Editor ---------- */

/** One photo with its hidden fields. The script fills `upload` after a new photo was sent. */
function photo(f, { prefix, i, kind = "product", image, upload, label = "photo", optional = false }) {
  const src = upload ? `/admin/uploads/${upload}.webp` : image ? `/admin/photos/${kind}/${image}.webp` : null;
  const id = f.rowId(`${prefix}_image`, i);
  return html`<div class="photo photo--${kind}" data-photo="${kind}">
    <span class="photo__view" data-view>${src ? html`<img src="${src}" alt="Current photo">` : html`<span class="nophoto">No photo</span>`}</span>
    <input type="hidden" name="${prefix}_image" value="${image ?? ""}"><input type="hidden" name="${prefix}_upload" value="${upload ?? ""}">
    <span class="photo__do"><label class="btn btn--quiet file">Choose ${label}<input type="file"${f.attrs(id)} accept="image/jpeg,image/png,image/webp" aria-label="Choose a ${label}"></label>
    ${optional && html`<button type="button" class="link" data-clear>Remove photo</button>`}</span>
    ${f.error(id)}<small data-photo-status role="status"></small></div>`;
}

/** A list the person can add to, reorder and shorten. The template holds one empty row. */
function rowList(f, { items, row, add, empty = {}, name }) {
  const item = (value, i) => html`<li class="rowitem">${row(value, i)}
    <div class="rowitem__tools"><span class="moves"><button type="button" class="btn btn--quiet" data-move="-1" aria-label="Move up">↑</button><button type="button" class="btn btn--quiet" data-move="1" aria-label="Move down">↓</button></span>
    <button type="button" class="link" data-remove>Remove</button></div></li>`;
  return html`<div data-rows="${name}"${f.attrs(name)} tabindex="-1"><ol class="rows" data-list>${items.map(item)}</ol><template>${item(empty, -1)}</template>
    <button type="button" class="btn btn--quiet" data-add>${add}</button>${f.error(name)}</div>`;
}

/** Someone else saved this product meanwhile: what they changed, and what saving would undo. */
function clash(f, { slug, was, conflicts, kept }) {
  const side = (title, lines) => html`<div><p>${title}</p><pre>${lines.length ? lines.join("\n") : "(nothing)"}</pre></div>`;
  return html`<section class="card form clash" role="alert"><h2>Someone else changed this product while you were editing</h2>
    <p>Your changes are not saved yet.</p>
    ${kept.length > 0 && html`<p>Their changes to these parts are already in the form below: ${kept.join(", ")}.</p>`}
    ${conflicts.length > 0 ? html`<p>You both changed the parts below. The form has your version.</p>
      ${conflicts.map((c) => html`<h3>${c.label}</h3><div class="pair">${side("Theirs, on the site now", c.theirs)}${side("Yours", c.mine)}</div>`)}
      <input type="hidden" name="was" value="${JSON.stringify(was)}">
      ${f.check(`Overwrite their changes to: ${conflicts.map((c) => c.label).join(", ")}`, "overwrite", "yes", false, { need: "row" })}
      <p class="note">To keep theirs, put their text back in the form, or <a href="/admin/products/${slug}">drop your changes and open the current version</a>.</p>`
    : html`<p>Nothing of theirs is lost. Check the form, then save.</p>`}
  </section>`;
}

export function productPage({ product: p, uploads = {}, listings, isNew, base, was, conflicts = [], kept = [], session, icons, faq, problems = [], notice, hidden, tiles = [] }) {
  const text = (value) => toField(value ?? "");
  const long = (value) => toField(value ?? "", true);
  const iconOptions = (value) => options(Object.fromEntries(icons.map((icon) => [icon, icon.replaceAll("-", " ")])), value ?? "microchip");
  const colourNames = p.colours.map((colour) => colour.name);
  const f = fields(problems);
  const { input, area, select } = f;
  const row = (i) => ({ i, need: "row" });
  const counted = (max) => ({ need: true, extra: html`data-max="${max}"`, count: html`<small data-count></small>` });

  return html`<div class="pagehead"><div><h1>${isNew ? "Add a product" : p.name}</h1>
      <p><a href="/admin/products">All products</a>${!isNew && html` · <a href="/products/${p.slug}/" target="_blank" rel="noopener">See its page</a> · <a href="/admin/products/new?from=${p.slug}">Copy to a new product</a>`}</p></div></div>
  ${notice && html`<p class="notice notice--editor">${notice}</p>`}
  ${errorList(problems, "notice--editor")}
  <form class="editor" method="post" action="/admin/products/${isNew ? "new" : p.slug}" data-editor>${csrf(session)}
    ${base && html`<input type="hidden" name="base" value="${JSON.stringify(base)}">`}
    ${(conflicts.length > 0 || kept.length > 0) && clash(f, { slug: p.slug, was, conflicts, kept })}
    ${requiredNote}

    <section class="card form"><h2>Basics</h2>
      ${input("Name", "name", p.name, { need: true })}
      ${isNew && input("Page address", "slug", p.slug, { need: true, extra: html`pattern="[a-z0-9]+(-[a-z0-9]+)*" autocapitalize="none" data-slug`, hint: "The page will be at mobilecart.ph/products/ followed by this. It cannot be changed later." })}
      <div class="pair">${select("Availability", "status", options(STATUSES, p.status))}
      ${select("Category", "category", options(CATEGORIES, p.category))}</div>
      <div class="pair">${input("Line under availability", "stock_note", text(p.stock_note), { need: true })}${input("Brand", "brand", p.brand, { need: true })}</div>
      ${area("Badges", "badges", p.badges.join("\n"), 2, { hint: "One per line, for example NEW RELEASE. Leave empty for none." })}
    </section>

    <section class="card form"><h2>Colours</h2>
      <p class="note">Square photos on a transparent background look best. Other shapes are centred with clear space around them. A replaced photo can take an hour to show for people who saw the old one.</p>
      ${rowList(f, { name: "colour", items: p.colours, add: "Add a colour", empty: { hex: "#1d1d1f" }, row: (c, i) => html`
        <div class="colour">${photo(f, { prefix: "colour", i, image: c.image, upload: uploads[`colours.${i}`], optional: true })}
        <div class="colour__text">${input("Name", "colour_name", c.name, { ...row(i), extra: html`data-colour-name` })}
        ${input("Swatch", "colour_hex", /^#[0-9a-f]{6}$/.test(c.hex) ? c.hex : "#1d1d1f", { i, extra: html`type="color"` })}</div></div>
        <input type="hidden" name="colour_was" value="${c.name ?? ""}">` })}
      ${select("First colour shown", "default_colour", options(Object.fromEntries(colourNames.map((name) => [name, name])), p.default_colour), { extra: html`data-default-colour`, hint: "Its photo is the main photo of the product." })}
    </section>

    <section class="card form"><h2>Gallery</h2>
      <p class="note">Leave this empty to show the photo of every colour. A product without colours needs at least one photo here; the first one is its main photo.</p>
      ${rowList(f, { name: "gallery", items: p.gallery ?? [], add: "Add a photo", row: (g, i) => (g.colour
        ? html`<p>The photo of <b>${g.colour}</b></p><input type="hidden" name="gallery_colour" value="${g.colour}"><input type="hidden" name="gallery_image"><input type="hidden" name="gallery_upload"><input type="hidden" name="gallery_alt">`
        : html`<input type="hidden" name="gallery_colour"><div class="colour">${photo(f, { prefix: "gallery", i, image: g.image, upload: uploads[`gallery.${i}`] })}<div class="colour__text">${input("What the photo shows", "gallery_alt", g.alt, { i })}</div></div>`) })}
    </section>

    <section class="card form"><h2>Capacities or other options</h2>
      ${area("Options", "capacities", p.capacities.map(text).join("\n"), 4, { hint: "One per line, for example 256GB. The first is preselected. Leave empty for none." })}
      ${input("Heading over the options", "capacity_label", p.capacity_label, { hint: "Leave empty for “Capacity”. Others in use: Storage, Configuration, Case size." })}
    </section>

    <section class="card form"><h2>Feature bar</h2><p class="note">At least one. The design is made for three.</p>
      ${rowList(f, { name: "feature", items: p.features, add: "Add a feature", row: (item, i) => html`
        <div class="pair">${input("Title", "feature_title", text(item.title), row(i))}${select("Icon", "feature_icon", iconOptions(item.icon), { i })}</div>${area("Text", "feature_text", long(item.text), 3, row(i))}` })}
    </section>

    <section class="card form"><h2>Description</h2>
      ${area("Large heading", "heading", long(p.heading), 2, { hint: "Leave empty to use the name. A new line breaks the heading there." })}
      ${area("Text", "description", long(p.description), 6, { need: true, hint: "For bold, type <b>words</b>. Links and other formatting are not possible." })}
    </section>

    <section class="card form"><h2>In the box</h2>
      ${photo(f, { prefix: "box", kind: "box", image: p.box.image, upload: uploads.box, label: "box photo", optional: true })}
      ${area("Items", "box_items", p.box.items.map(text).join("\n"), 4, { need: true, hint: "One per line" })}
      ${input("Note under the list", "box_note", text(p.box.note))}
    </section>

    <section class="card form"><h2>Specifications</h2><p class="note">At least one line.</p>
      ${rowList(f, { name: "spec", items: p.specs, add: "Add a line", row: (s, i) => html`${input("Name", "spec_term", text(s.term), row(i))}${area("Detail", "spec_detail", long(s.detail), 2, row(i))}` })}
    </section>

    <section class="card form"><h2>Questions and answers</h2>
      <label class="check"><input type="checkbox" name="own_faq" value="yes"${p.faq ? html` checked` : ""} data-shows="faq"> Use different questions for this product</label>
      <p class="note">Otherwise the page shows the ${faq.length} questions shared by all products.</p>
      <div data-shown-by="faq">${rowList(f, { name: "faq", items: p.faq ?? faq, add: "Add a question", row: (q, i) => html`${input("Question", "faq_q", text(q.q), row(i))}${area("Answer", "faq_a", long(q.a), 3, row(i))}
        <input type="hidden" name="faq_in_schema" value="${q.in_schema === false ? "no" : ""}">` })}</div>
    </section>

    <section class="card form"><h2>Search result</h2>
      ${input("Title", "seo_title", p.seo.title, counted(TITLE_MAX))}
      ${area("Description", "seo_description", p.seo.description, 4, counted(DESCRIPTION_MAX))}
    </section>

    <section class="card form"><h2>Where it is listed</h2>
      <p class="note">Most products need two: a shelf on the shop page and the category page. A new tile goes first. <a href="/admin/products/order">Change the order</a></p>
      <fieldset class="pages__list"><legend class="vh">Listings</legend>${Object.entries(LISTINGS).map(([key, label]) => html`<label class="check"><input type="checkbox" name="listing" value="${key}"${listings.includes(key) ? html` checked` : ""}> ${label}</label>`)}</fieldset>
    </section>

    <div class="savebar"><span data-dirty role="status">No changes yet</span><button class="btn">${isNew ? "Add and publish" : "Save and publish"}</button></div>
  </form>
  ${!isNew && html`<section class="card form"><h2>Hide or delete</h2>
    <p>${hidden ? "This product is hidden from the shop pages." : "Hiding takes the product off every shop page."} Its own page keeps working for people who have the link and for search engines.</p>
    <form method="post" action="/admin/products/${p.slug}/${hidden ? "show" : "hide"}">${csrf(session)}<button class="btn btn--quiet">${hidden ? "Show it again" : "Hide from the shop pages"}</button></form>
    ${tiles.length ? html`<p class="note">It cannot be deleted while these shop tiles open its page: ${tiles.join(", ")}.</p>`
      : html`<form method="post" action="/admin/products/${p.slug}/delete">${csrf(session)}
        <label class="check"><input type="checkbox" name="sure" value="yes" required> Delete ${p.name}, its page and its photos. Links to it will stop working.</label>
        <button class="btn btn--quiet btn--danger">Delete</button></form>`}
  </section>`}`;
}

export function orderPage({ listing, tiles, version, session }) {
  return html`<div class="pagehead"><div><h1>Order on the shop pages</h1><p><a href="/admin/products">All products</a></p></div></div>
  <form class="switcher" method="get" action="/admin/products/order"><label>Page <select name="listing">${options(LISTINGS, listing)}</select></label><button class="btn btn--quiet">Show</button></form>
  <form method="post" action="/admin/products/order?listing=${listing}" data-arrange>${csrf(session)}<input type="hidden" name="version" value="${version}">
    <h2>${LISTINGS[listing]}</h2>
    <ol class="products products--order card" data-list>${tiles.map((tile) => html`<li><input type="hidden" name="tile" value="${tile.key}">${thumb(tile.image)}
      <span>${tile.slug ? html`<a href="/admin/products/${tile.slug}">${tile.name}</a>` : html`<span>${tile.name}</span> <small>has no page of its own</small>`}</span>
      <span class="moves"><button type="button" class="btn btn--quiet" data-move="-1" aria-label="Move ${tile.name} up">↑</button><button type="button" class="btn btn--quiet" data-move="1" aria-label="Move ${tile.name} down">↓</button></span></li>`)}</ol>
    <div class="savebar"><span data-dirty role="status">No changes yet</span><button class="btn">Save and publish</button></div>
  </form>`;
}
