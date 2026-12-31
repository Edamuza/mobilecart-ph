// Build-time delivery optimisation, run by `astro build` over the finished
// output (astro:build:done). The sources under public/assets stay readable in
// the repository; only the files in the build folder are touched.
//
//   CSS  — minified with lightningcss (no compat transforms: the output keeps
//          modern syntax and targets modern browsers).
//   JS   — minified with rolldown (the same oxc-based minifier vite already
//          ships). Every source file is a self-contained IIFE, so each is
//          minified on its own, without bundling.
//   Hash — CSS, JS and font files are renamed to <name>.<8 hex of sha256>.<ext>
//          and every reference in the built HTML is rewritten to match. A file
//          that changes gets a new address, so the server can cache these for
//          a year (see deploy/nginx-mobilecart.ph.conf); photos keep their
//          fixed addresses and are not hashed.
//
// inlineCss: when true, the minified stylesheets are inlined into each page's
// <head> instead of being linked, removing the render-blocking stylesheet
// requests (measured against the linked version; whichever is faster ships).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { transform as cssTransform } from "lightningcss";
import { rolldown } from "rolldown";

const FONT_EXT = new Set([".woff2", ".woff"]);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function sha8(buf) {
  return createHash("sha256").update(buf).digest("hex").slice(0, 8);
}

/** <stem>.<ext> -> <stem>.<hash>.<ext> */
function hashedName(file, hash) {
  return file.replace(/(\.[^.]+)$/, `.${hash}$1`);
}

function rewriteCssFontUrls(css, fontMap) {
  // The fonts.css source uses plain absolute paths; keep the matcher simple
  // and tolerant of quotes and whitespace.
  return css.replace(/url\(\s*(['"]?)(\/assets\/fonts\/[^'")\s]+)\1\s*\)/g, (m, quote, path) => {
    const to = fontMap.get(path);
    return to ? `url(${quote}${to}${quote})` : m;
  });
}

export default function optimize({ inlineCss = false } = {}) {
  return {
    name: "optimize-delivery",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const assetDir = join(root, "assets");
        const cssMap = new Map(); // /assets/css/<file> -> /assets/css/<hashed>
        const jsMap = new Map(); // /assets/js/<file> -> /assets/js/<hashed>
        const fontMap = new Map(); // /assets/fonts/<file> -> /assets/fonts/<hashed>
        const cssText = new Map(); // linked path -> minified CSS, for inlining

        // Fonts: hashed as they are, no transformation.
        for (const file of walk(join(assetDir, "fonts"))) {
          if (!FONT_EXT.has(file.slice(file.lastIndexOf(".")))) continue;
          const path = "/assets/fonts/" + file.split("/").pop();
          const to = "/assets/fonts/" + hashedName(file.split("/").pop(), sha8(readFileSync(file)));
          if (to !== path) {
            renameSync(file, join(assetDir, "fonts", to.split("/").pop()));
            fontMap.set(path, to);
            logger.info(`fonts: ${file.split("/").pop()} -> ${to.split("/").pop()}`);
          }
        }

        // CSS: minify, point at the hashed fonts, hash the result.
        for (const file of walk(join(assetDir, "css"))) {
          if (!file.endsWith(".css")) continue;
          const name = file.split("/").pop();
          const path = "/assets/css/" + name;
          const { code } = cssTransform({
            filename: name,
            code: readFileSync(file),
            minify: true,
            sourceMap: false,
          });
          const text = rewriteCssFontUrls(code.toString("utf8"), fontMap);
          const hash = sha8(Buffer.from(text, "utf8"));
          const to = "/assets/css/" + hashedName(name, hash);
          cssText.set(path, text);
          if (inlineCss) {
            rmSync(file);
            logger.info(`css: ${name} inlined (${text.length} bytes)`);
          } else {
            writeFileSync(hashedName(file, hash), text);
            rmSync(file);
            cssMap.set(path, to);
            logger.info(`css: ${name} -> ${to.split("/").pop()} (${text.length} bytes)`);
          }
        }

        // JS: minify each file on its own (they are independent IIFEs), hash.
        // The output is loaded as a classic script, so it must keep classic
        // semantics: format "iife" wraps the module in (function(){...})()
        // with its own "use strict". "esm" would drop the directive (ESM is
        // strict by definition), the file would then run sloppy, and Annex B
        // hoisting of the minifier's block-scoped names could clobber outer
        // names (as it did to the product gallery). The guard below refuses
        // an output that lost the directive its source had.
        for (const file of walk(join(assetDir, "js"))) {
          if (!file.endsWith(".js")) continue;
          const name = file.split("/").pop();
          const path = "/assets/js/" + name;
          const source = readFileSync(file, "utf8");
          const bundle = await rolldown({ input: file });
          const { output } = await bundle.generate({ format: "iife", minify: true });
          await bundle.close();
          const text = output[0].code;
          if (source.includes('"use strict"') && !text.includes('"use strict"')) {
            throw new Error(`optimize: ${name} lost its "use strict" in minification`);
          }
          const hash = sha8(Buffer.from(text, "utf8"));
          const to = "/assets/js/" + hashedName(name, hash);
          writeFileSync(hashedName(file, hash), text);
          rmSync(file);
          jsMap.set(path, to);
          logger.info(`js: ${name} -> ${to.split("/").pop()} (${text.length} bytes)`);
        }

        // HTML: rewrite asset addresses, and inline the stylesheets when asked.
        // A `?v=N` query string on a reference is dropped: the hash in the
        // file's own name replaces hand-bumped versions.
        const linkRe = /<link\s+[^>]*rel="stylesheet"[^>]*>/g;
        const addressRe = /(href|src)="(\/assets\/(?:css|js|fonts)\/[^"?]+)(?:\?[^"]*)?"/g;
        let pages = 0;
        for (const file of walk(root)) {
          if (!file.endsWith(".html")) continue;
          const html0 = readFileSync(file, "utf8");
          let html = html0;
          if (inlineCss) {
            html = html.replace(linkRe, (tag) => {
              const m = /href="(\/assets\/css\/[^"]+)"/.exec(tag);
              const text = m && cssText.get(m[1]);
              return text ? `<style>${text}</style>` : tag;
            });
          }
          const map = inlineCss ? new Map([...jsMap, ...fontMap]) : new Map([...cssMap, ...jsMap, ...fontMap]);
          html = html.replace(addressRe, (tag, attr, path) => {
            const to = map.get(path);
            return to ? `${attr}="${to}"` : tag;
          });
          if (html !== html0) {
            writeFileSync(file, html);
            pages++;
          }
        }
        logger.info(`rewrote ${pages} page${pages === 1 ? "" : "s"}${inlineCss ? " (stylesheets inlined)" : ""}`);

        // Nothing may point at /assets/css|js|fonts and fail to exist.
        const missing = [];
        for (const file of walk(root)) {
          const refs = file.endsWith(".html") ? readFileSync(file, "utf8").match(addressRe) || []
            : file.endsWith(".css") ? readFileSync(file, "utf8").match(/url\(\s*['"]?(\/assets\/fonts\/[^'")\s]+)/g) || [] : [];
          for (const ref of refs) {
            const path = (ref.match(/(\/assets\/[^"?]+)/) || [])[1];
            if (path && !existsSync(join(root, ...path.split("/")))) missing.push(`${relative(root, file)} -> ${path}`);
          }
        }
        if (missing.length) throw new Error(`optimize: dangling references\n  ${missing.join("\n  ")}`);
      },
    },
  };
}
