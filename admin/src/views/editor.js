import { html } from "../html.js";

/* Parts that the product editor and the post editor share. */

export const options = (choices, value) => Object.entries(choices).map(([key, label]) => html`<option value="${key}"${key === value ? html` selected` : ""}>${label}</option>`);

/** One photo with its hidden fields. The script fills `upload` after a new photo was sent. `view`: where to see `image`. */
export function photo(f, { prefix, i, kind = "product", image, view = `/admin/photos/${kind}/${image}.webp`, upload, label = "photo", optional = false }) {
  const src = upload ? `/admin/uploads/${upload}.webp` : image ? view : null;
  const id = f.rowId(`${prefix}_image`, i);
  return html`<div class="photo photo--${kind}" data-photo="${kind}">
    <span class="photo__view" data-view>${src ? html`<img src="${src}" alt="Current photo">` : html`<span class="nophoto">No photo</span>`}</span>
    <input type="hidden" name="${prefix}_image" value="${image ?? ""}"><input type="hidden" name="${prefix}_upload" value="${upload ?? ""}">
    <span class="photo__do"><label class="btn btn--quiet file">Choose ${label}<input type="file"${f.attrs(id)} accept="image/jpeg,image/png,image/webp" aria-label="Choose a ${label}"></label>
    ${optional && html`<button type="button" class="link" data-clear${!src && html` hidden`}>Remove photo</button>`}</span>
    ${f.error(id)}<small data-photo-status role="status"></small></div>`;
}

/** A list the person can add to, reorder and shorten. The template holds one empty row. */
export function rowList(f, { items, row, add, empty = {}, name }) {
  const item = (value, i) => html`<li class="rowitem">${row(value, i)}
    <div class="rowitem__tools"><span class="moves"><button type="button" class="btn btn--quiet" data-move="-1" aria-label="Move up">↑</button><button type="button" class="btn btn--quiet" data-move="1" aria-label="Move down">↓</button></span>
    <button type="button" class="link" data-remove>Remove</button></div></li>`;
  return html`<div data-rows="${name}"${f.attrs(name)} tabindex="-1"><ol class="rows" data-list>${items.map(item)}</ol><template>${item(empty, -1)}</template>
    <button type="button" class="btn btn--quiet" data-add>${add}</button>${f.error(name)}</div>`;
}

/** Someone else saved this product or post (`what`) meanwhile: what they changed, and what saving would undo. */
export function clash(f, { what, href, theirs = "Theirs, on the site now", was, conflicts, kept }) {
  const side = (title, lines) => html`<div><p>${title}</p><pre>${lines.length ? lines.join("\n") : "(nothing)"}</pre></div>`;
  return html`<section class="card form clash" role="alert"><h2>Someone else changed this ${what} while you were editing</h2>
    <p>Your changes are not saved yet.</p>
    ${kept.length > 0 && html`<p>Their changes to these parts are already in the form below: ${kept.join(", ")}.</p>`}
    ${conflicts.length > 0 ? html`<p>You both changed the parts below. The form has your version.</p>
      ${conflicts.map((c) => html`<h3>${c.label}</h3><div class="pair">${side(theirs, c.theirs)}${side("Yours", c.mine)}</div>`)}
      <input type="hidden" name="was" value="${JSON.stringify(was)}">
      ${f.check(`Overwrite their changes to: ${conflicts.map((c) => c.label).join(", ")}`, "overwrite", "yes", false, { need: "row" })}
      <p class="note">To keep theirs, put their text back in the form, or <a href="${href}">drop your changes and open the current version</a>.</p>`
    : html`<p>Nothing of theirs is lost. Check the form, then save.</p>`}
  </section>`;
}
