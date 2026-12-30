/* Shows the Markdown that a post may use, for the preview and for checking what
   an answer contains. The site itself uses Astro's renderer, so this one is
   close, not equal. Text always goes through html``, which escapes it. */
import { html } from "./html.js";

const TARGET = String.raw`\(\s*((?:[^\s()\\]|\([^\s()]*\))+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)`;
const LINK = new RegExp(String.raw`^\[((?:[^\[\]\\]|\\.|\[[^\[\]]*\])*)\]${TARGET}`);
const IMAGE = new RegExp(String.raw`^!\[([^\[\]]*)\]${TARGET}`);
const MARKS = [[/^\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/, "strong"], [/^__(?=\S)([\s\S]*?\S)__(?![_\w])/, "strong"], [/^\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/, "em"], [/^_(?=[^\s_])([\s\S]*?[^\s_])_(?!\w)/, "em"], [/^~~(?=\S)([\s\S]*?\S)~~/, "del"], [/^~(?=[^\s~])([\s\S]*?[^\s~])~(?!~)/, "del"]];
const TAGS = { strong: (body) => html`<strong>${body}</strong>`, em: (body) => html`<em>${body}</em>`, del: (body) => html`<del>${body}</del>` };

/** Addresses a link may have: a whole one, or a place on this site. */
export const LINK_TARGET = /^(?:https?:\/\/[^\s/]|mailto:[^\s]|tel:[+\d]|\/(?!\/)|#)/i;

const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
const closes = (line, fence) => { const text = line.trim(); return text.length >= fence.length && text === fence[0].repeat(text.length) && /^ {0,3}\S/.test(line); };
// How far a link or a mark may reach. Without a limit, a long text full of unclosed ones would keep the server busy.
const REACH = 3000;

/** The text without its code, which is shown as it is typed. Code that goes over a line end is left in: rather check too much than too little. */
function withoutCode(markdown) {
  let fence = null;
  return markdown.split("\n").map((line) => {
    if (fence) { if (closes(line, fence)) fence = null; return ""; }
    fence = FENCE.exec(line)?.[1] ?? null;
    return fence ? "" : line.replace(/(?<![\\`])(`+)(?!`)(.*?[^`])\1(?!`)/g, "code");
  }).join("\n");
}

/** Every image and link, as { text, target }, and every address that becomes a link by itself. */
export function targets(markdown) {
  const text = withoutCode(markdown);
  const found = { images: [], links: [], addresses: [...text.matchAll(/(?:https?:\/\/|(?<![\w./-])(www\.))[^\s<>()[\]|]+/gi)].map(([address, www]) => (www ? "http://" : "") + address.replace(/(?<![.,:;!?*_~'"])[.,:;!?*_~'"]+$/, "")) };
  // [name]: address, for links written as [words][name]. [^1]: is a footnote.
  for (const [, name, target] of text.matchAll(/^ {0,3}\[(?!\^)((?:[^[\]\\\n]|\\.)+)\]:[ \t]*\n?[ \t]*(\S+)/gm)) found.links.push({ text: name, target });
  for (let at = text.indexOf("["); at >= 0; at = text.indexOf("[", at + 1)) {
    if (text[at - 1] === "\\") continue;
    const image = text[at - 1] === "!" && text[at - 2] !== "\\";
    const match = image ? IMAGE.exec(text.slice(at - 1, at + REACH)) : LINK.exec(text.slice(at, at + REACH));
    if (match) found[image ? "images" : "links"].push({ text: match[1], target: match[2] });
    else if (image) found.images.push({ text: "", target: "" });
  }
  return found;
}

/** `image(target, alt)` draws an image. */
export function markdown(source, { image = (target, alt) => html`<img src="${target}" alt="${alt}">` } = {}) {
  function inline(text) {
    const out = [];
    let plain = "";
    const push = (item) => { if (plain) out.push(plain); plain = ""; out.push(item); };
    for (let at = 0; at < text.length;) {
      const rest = text.slice(at, at + REACH);
      const char = rest[0];
      let match;
      if (char === "\\" && /^\\[!-/:-@[-`{-~]/.test(rest)) { plain += rest[1]; at += 2; continue; }
      if ((match = /^(?: {2,}|\\)\n/.exec(rest))) push(html`<br>`);
      else if (char === "`" && (match = /^(`+)(?!`)([\s\S]*?[^`])\1(?!`)/.exec(rest))) push(html`<code>${match[2].trim()}</code>`);
      else if (char === "!" && (match = IMAGE.exec(rest))) push(image(match[2], match[1]));
      else if (char === "[" && (match = LINK.exec(rest))) {
        push(LINK_TARGET.test(match[2]) ? html`<a href="${match[2]}" target="_blank" rel="noopener">${inline(match[1])}</a>` : inline(match[1]));
      } else if (/[*_~]/.test(char) && !(char === "_" && /\w/.test(text[at - 1] ?? ""))) {
        const mark = MARKS.find(([pattern]) => (match = pattern.exec(rest)));
        if (mark) push(TAGS[mark[1]](inline(match[1])));
      }
      if (match) { at += match[0].length; continue; }
      plain += char;
      at += 1;
    }
    if (plain) out.push(plain);
    return out;
  }

  const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)/;
  const INDENTED = /^(?: {4}| {0,3}\t)/;
  const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
  const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)/;
  const DIVIDER = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
  const cells = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
  const isTable = (lines, i) => lines[i].includes("|") && i + 1 < lines.length && DIVIDER.test(lines[i + 1]) && cells(lines[i]).length === cells(lines[i + 1]).length;

  function heading(level, text) {
    const body = inline(text);
    return [html`<h1>${body}</h1>`, html`<h2>${body}</h2>`, html`<h3>${body}</h3>`, html`<h4>${body}</h4>`, html`<h5>${body}</h5>`, html`<h6>${body}</h6>`][level - 1];
  }

  /** `tight`: inside a list without blank lines, where text is not wrapped in paragraphs. `depth`: how many quotes and lists this is in. */
  function blocks(lines, tight = false, depth = 0) {
    if (depth > 20) return lines.join("\n");
    const out = [];
    for (let i = 0; i < lines.length;) {
      const line = lines[i];
      let match;
      if (!line.trim()) { i += 1; continue; }
      if ((match = HEADING.exec(line))) { out.push(heading(match[1].length, line.trim().slice(match[1].length).trim().replace(/(?:^|[ \t])#+$/, "").trim())); i += 1; continue; }
      if (INDENTED.test(line)) {
        const code = [];
        for (; i < lines.length && (INDENTED.test(lines[i]) || !lines[i].trim()); i += 1) code.push(lines[i].replace(INDENTED, ""));
        out.push(html`<pre><code>${code.join("\n").trimEnd()}</code></pre>`);
        continue;
      }
      if ((match = FENCE.exec(line))) {
        const code = [];
        for (i += 1; i < lines.length && !closes(lines[i], match[1]); i += 1) code.push(lines[i]);
        i += 1;
        out.push(html`<pre><code>${code.join("\n")}</code></pre>`);
        continue;
      }
      if (RULE.test(line)) { out.push(html`<hr>`); i += 1; continue; }
      if (/^ {0,3}>/.test(line)) {
        const quoted = [];
        for (; i < lines.length && lines[i].trim(); i += 1) quoted.push(lines[i].replace(/^ {0,3}> ?/, ""));
        out.push(html`<blockquote>${blocks(quoted, false, depth + 1)}</blockquote>`);
        continue;
      }
      if ((match = ITEM.exec(line))) {
        const ordered = /\d/.test(match[2]);
        const sameList = (text) => { const item = ITEM.exec(text); return item && /\d/.test(item[2]) === ordered && !RULE.test(text) ? item : null; };
        const items = [];
        let loose = false;
        for (let item; i < lines.length && (item = sameList(lines[i]));) {
          const width = item[1].length + item[2].length + Math.min(item[3].length || 1, 4);
          const own = [lines[i].slice(width)];
          for (i += 1; i < lines.length; i += 1) {
            const next = lines[i];
            if (!next.trim()) {
              // A blank line ends the item unless what follows still belongs to it or to the list.
              const after = lines.slice(i).find((l) => l.trim());
              if (after === undefined || !(after.startsWith(" ".repeat(width)) || sameList(after))) break;
              loose = true;
              own.push("");
            } else if (next.startsWith(" ".repeat(width))) own.push(next.slice(width));
            else if (ITEM.test(next) || !own.at(-1)) break;
            else own.push(next.trim());
          }
          items.push(own);
        }
        const body = items.map((own) => html`<li>${blocks(own, !loose, depth + 1)}</li>`);
        out.push(ordered ? html`<ol start="${parseInt(match[2], 10)}">${body}</ol>` : html`<ul>${body}</ul>`);
        continue;
      }
      if (isTable(lines, i)) {
        const head = cells(line);
        const rows = [];
        for (i += 2; i < lines.length && lines[i].trim() && lines[i].includes("|"); i += 1) rows.push(cells(lines[i]));
        out.push(html`<div class="scroll"><table><thead><tr>${head.map((cell) => html`<th scope="col">${inline(cell)}</th>`)}</tr></thead>
          <tbody>${rows.map((row) => html`<tr>${head.map((_, n) => html`<td>${inline(row[n] ?? "")}</td>`)}</tr>`)}</tbody></table></div>`);
        continue;
      }
      const text = [];
      for (; i < lines.length && lines[i].trim(); i += 1) {
        if (text.length) {
          const level = /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[i])?.[1][0];
          if (level) { out.push(heading(level === "=" ? 1 : 2, text.splice(0).join("\n"))); i += 1; break; }
          if (HEADING.test(lines[i]) || FENCE.test(lines[i]) || RULE.test(lines[i]) || /^ {0,3}>/.test(lines[i]) || /^ {0,3}(?:[-*+]|1[.)]) /.test(lines[i]) || isTable(lines, i)) break;
        }
        text.push(lines[i].trimStart());
      }
      if (text.length) out.push(tight ? inline(text.join("\n").trimEnd()) : html`<p>${inline(text.join("\n").trimEnd())}</p>`);
    }
    return out;
  }
  return html`${blocks(source.split("\n"))}`;
}

/** The names of the HTML elements that `source` turns into. */
export const elements = (source) => new Set([...String(markdown(source)).matchAll(/<([a-z][a-z0-9]*)/g)].map(([, name]) => name));
