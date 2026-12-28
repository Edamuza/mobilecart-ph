import { html } from "../html.js";
import { plural } from "./layout.js";

/* Form fields that know what is wrong with them. A problem is { field, where, what }: `field` is the name of an
   input, with "-2" added for the third row of a list, or null when it is about no single field. */

/** The list at the top of a form that was not accepted, each problem linking to its field. */
export const errorList = (problems, width = "") => problems.length > 0 && html`<div class="notice notice--bad ${width}" role="alert" tabindex="-1" data-errors>
  <p>Not saved yet. ${plural(problems.length, "thing")} to fix:</p>
  <ul>${problems.map(({ field, where, what }) => html`<li>${field ? html`<a href="#f-${field}">${where}: ${what}</a>` : html`${where}: ${what}`}</li>`)}</ul></div>`;

const star = html` <span class="req" aria-hidden="true">*</span>`;
export const requiredNote = html`<p class="note"><span class="req">*</span> Must be filled in</p>`;

export function fields(problems = []) {
  const wrong = (id) => problems.filter((problem) => problem.field === id).map((problem) => problem.what);
  /** The id of a field, and its error state. A row that is only a template (`i` below 0) has neither. */
  const attrs = (id) => id && html` id="f-${id}"${wrong(id).length > 0 && html` aria-invalid="true" aria-describedby="e-${id}"`}`;
  const error = (id) => id && wrong(id).length > 0 && html`<small class="error" id="e-${id}">${wrong(id).join(". ")}</small>`;
  const rowId = (name, i) => (i === undefined ? name : i < 0 ? null : `${name}-${i}`);

  /** `need`: true when the browser itself should insist on it, "row" when it is needed only if the row is used. */
  function labelled(label, name, control, { i, need, hint, count }) {
    const id = rowId(name, i);
    return html`<label><span>${label}${need && star}</span>${control(html`name="${name}"${attrs(id)}${need === true && html` required`}`)}${error(id)}${count}${hint && html`<small>${hint}</small>`}</label>`;
  }
  return {
    attrs, error, rowId, wrong,
    input: (label, name, value, options = {}) => labelled(label, name, (a) => html`<input ${a} value="${value ?? ""}" ${options.extra}>`, options),
    area: (label, name, value, rows, options = {}) => labelled(label, name, (a) => html`<textarea ${a} rows="${rows}" ${options.extra}>${value ?? ""}</textarea>`, options),
    select: (label, name, choices, options = {}) => labelled(label, name, (a) => html`<select ${a} ${options.extra}>${choices}</select>`, options),
    check: (label, name, value, checked, options = {}) => html`<label class="check"><input type="checkbox" name="${name}" value="${value}"${attrs(name)}${checked && html` checked`} ${options.extra}> <span>${label}${options.need && star}</span></label>${error(name)}`,
  };
}
