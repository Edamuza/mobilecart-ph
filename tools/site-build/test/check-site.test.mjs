// The check that every build must pass before it is published: .github/scripts/check_site.py
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";

const SCRIPT = resolve(import.meta.dirname, "../../../.github/scripts/check_site.py");
const PAGES = ["", "about/", "contact/", "privacy/", "products/", "products/iphone/", "products/mac/", "products/ipad/", "products/accessories/"];
const page = (path, { title = `Page ${path}`, canonical = `https://mobilecart.ph/${path}`, head = "", body = "", jsonLd = "{}" } = {}) =>
  `<!DOCTYPE html><html><head><title>${title}</title><meta name="description" content="x"><link rel="canonical" href="${canonical}">${head}<script type="application/ld+json">${jsonLd}</script></head><body>${body}</body></html>`;
const sitemap = (paths) => `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((path) => `<url><loc>https://mobilecart.ph/${path}</loc></url>`).join("")}</urlset>`;

/** Checks a small good site with `files` changed or, when null, left out. */
function check(t, files = {}) {
  const root = mkdtempSync(join(tmpdir(), "check-site-"));
  t.after(() => rmSync(root, { recursive: true }));
  const site = { "robots.txt": "", "sitemap.xml": sitemap(PAGES), "_astro/a b.css": "a{background:url(/pic.webp)}", "pic.webp": "", ...Object.fromEntries(PAGES.map((path) => [`${path}index.html`, page(path)])), ...files };
  for (const [file, content] of Object.entries(site)) {
    if (content === null) continue;
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  const run = spawnSync("python3", [SCRIPT, root], { encoding: "utf8" });
  return { code: run.status, problems: run.stdout.trim().split("\n").slice(1).map((line) => line.replace("::error::", "")) };
}

test("a good site passes, with the things Astro writes", (t) => {
  const body = '<a href="/about/">a</a><a href="../about/index.html?x=1#y">b</a><a href="#top">c</a><a href="mailto:x@example.com">d</a><a href="https://example.com/gone">e</a><style>a{background:url("/pic.webp"),url(data:image/png;base64,xx)}</style>';
  assert.deepEqual(check(t, {
    "contact/index.html": page("contact/", { head: '<link rel="stylesheet" href="/_astro/a%20b.css"><meta property="og:image" content="https://mobilecart.ph/pic.webp">', body }),
    "old/index.html": '<!doctype html><title>Redirecting</title><meta http-equiv="refresh" content="0;url=/about/"><link rel="canonical" href="https://mobilecart.ph/about/"><body><a href="/about/">x</a></body>',
    "404.html": page("404/", { canonical: "https://mobilecart.ph/404/" }),
  }), { code: 0, problems: [] });
});

test("says what is wrong, and where", (t) => {
  const cases = [
    [{ "index.html": page("", { body: '<a href="/products/gone/">x</a>' }) }, "index.html: broken link /products/gone/"],
    [{ "index.html": page("", { body: '<img data-srcset="/pic.webp 1w, /no.webp 2w">' }) }, "index.html: broken link /no.webp"],
    [{ "index.html": page("", { head: '<meta property="og:image" content="https://mobilecart.ph/no.webp">' }) }, "index.html: broken link https://mobilecart.ph/no.webp"],
    [{ "_astro/x.css": "a{background:url('../no.webp')}" }, "_astro/x.css: broken link ../no.webp"],
    [{ "about/index.html": page("about/", { title: "Page " }) }, "index.html: duplicate title 'Page', also on https://mobilecart.ph/about/"],
    [{ "about/index.html": page("about/", { canonical: "https://mobilecart.ph/" }) }, "about/index.html: canonical must be https://mobilecart.ph/about/, found https://mobilecart.ph/"],
    [{ "about/index.html": page("about/").replace(/<link.*?>/, "") }, "about/index.html: missing canonical"],
    [{ "about/index.html": page("about/").replace(/<meta.*?>/, "") }, "about/index.html: missing meta description"],
    [{ "about/index.html": page("about/").replace(/<script.*<\/script>/, "") }, "about/index.html: missing JSON-LD"],
    [{ "about/index.html": page("about/", { jsonLd: "{nope" }) }, /^about\/index\.html: invalid JSON-LD/],
    [{ "about/index.html": page("about/").replace("</html>", "") }, "about/index.html: no closing </html>, file looks cut off"],
    [{ "robots.txt": null }, "missing file: robots.txt"],
    [{ "sitemap.xml": null }, /^sitemap\.xml: cannot be read/],
    [{ "sitemap.xml": sitemap([...PAGES, "products/gone/"]) }, "sitemap.xml: no page for https://mobilecart.ph/products/gone/"],
    [{ "sitemap.xml": sitemap(PAGES.slice(1)) }, "sitemap.xml: does not list https://mobilecart.ph/"],
    [{ "sitemap.xml": sitemap([...PAGES, "about/"]) }, "sitemap.xml: lists https://mobilecart.ph/about/ twice"],
  ];
  for (const [files, problem] of cases) {
    const result = check(t, files);
    assert.equal(result.code, 1, String(problem));
    assert.equal(result.problems.length, 1, result.problems.join("\n"));
    assert[problem instanceof RegExp ? "match" : "equal"](result.problems[0], problem);
  }
});

test("a folder that is not there is a failure, not an empty success", () => {
  assert.equal(spawnSync("python3", [SCRIPT, "/nowhere/dist"]).status, 1);
});
