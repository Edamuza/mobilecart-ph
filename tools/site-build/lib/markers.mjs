// Generated blocks inside hand-written pages, between a pair of HTML comments:
// <!-- site-build:tiles:mac --> … <!-- /site-build:tiles -->
import { DataError } from "./errors.mjs";

export const markers = (kind, name) => [`<!-- site-build:${kind}:${name} -->`, `<!-- /site-build:${kind} -->`];

/** `html` with the lines between the block's markers replaced by `content`. `file` is for the error when the block is not there exactly once. */
export function replaceBlock(html, kind, name, content, file) {
  const [open, close] = markers(kind, name);
  const start = html.indexOf(open);
  const end = html.indexOf(close, start);
  if (start < 0 || end < 0 || html.indexOf(open, start + 1) >= 0) {
    throw new DataError([`${file}: needs exactly one ${open} … ${close} block`]);
  }
  const indent = html.slice(html.lastIndexOf("\n", start) + 1, start);
  return `${html.slice(0, start)}${open}\n${content}${indent}${html.slice(end)}`;
}
