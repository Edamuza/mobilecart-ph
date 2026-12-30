import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HttpError } from "./http.js";
import { SLUG } from "./site.js";

export const MAX_PHOTO = 15 * 1024 * 1024;
const MAX_PIXELS = 60_000_000; // a small file can still unpack into a huge picture
const KEEP_DAYS = 7;

/** Folders in the repository, sizes and names from tools/site-build/README.md, "Image names". The site serves public/ as its root. */
export const KINDS = {
  product: { folder: "public/assets/images/products", large: [1360, 1360], small: [680, 680] },
  box: { folder: "public/assets/images/pdp/box", large: [1120, 1352], small: [560, 676] },
  // The cover of a post. The site has one file of it; the small one is only for the admin.
  blog: { folder: "public/assets/images/blog", large: [1600, 900], small: [800, 450], single: true },
};
const UPLOAD = /^(product|box|blog)-[0-9a-f]{32}$/;

/** { width, height } read from the file's own bytes, or null when it is not a JPEG, PNG or WebP. */
export function pictureSize(bytes) {
  try {
    if (bytes.subarray(0, 8).equals(Buffer.from("\x89PNG\r\n\x1a\n", "latin1")) && bytes.toString("latin1", 12, 16) === "IHDR") {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    }
    if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") {
      const chunk = bytes.toString("latin1", 12, 16);
      if (chunk === "VP8 ") return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8X") return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
      if (chunk === "VP8L") {
        const bits = bytes.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      return null;
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      for (let at = 2; at < bytes.length;) {
        if (bytes[at] !== 0xff) return null;
        const marker = bytes[at + 1];
        if (marker === 0xff) { at += 1; continue; } // padding
        // Start-of-frame markers hold the size; C4, C8 and CC are something else.
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
        }
        at += 2 + bytes.readUInt16BE(at + 2);
      }
    }
  } catch { /* cut off before its size */ }
  return null;
}

/** Writes `input` as a WebP of exactly `size`, keeping transparency. */
export function cwebp(input, output, [width, height]) {
  const args = ["-quiet", "-q", "82", "-alpha_q", "90", "-exact", "-m", "6", "-sharp_yuv", "-metadata", "none", "-resize", String(width), String(height), input, "-o", output];
  return new Promise((resolve, reject) => {
    execFile("cwebp", args, { timeout: 60_000, env: { PATH: process.env.PATH } }, (error) => {
      if (!error) return resolve();
      reject(error.code === "ENOENT"
        ? new HttpError(503, "The server is missing cwebp, which prepares photos. Ask your developer to install the webp package.")
        : new HttpError(400, "That photo could not be read. Save it again as a JPEG or PNG and retry."));
    });
  });
}

/** Photos are prepared as soon as they are chosen and wait here until the product is saved. */
export function createPhotos({ dir, encode = cwebp, now = Date.now }) {
  const file = (id, size) => path.join(dir, id, `${size}.webp`);

  function forgetOld() {
    for (const id of readdirSync(dir)) {
      if (UPLOAD.test(id) && now() - statSync(path.join(dir, id)).mtimeMs > KEEP_DAYS * 86_400_000) rmSync(path.join(dir, id), { recursive: true });
    }
  }

  return {
    async add(kind, bytes) {
      if (!Object.hasOwn(KINDS, kind)) throw new HttpError(400, "Unknown kind of photo.");
      const { large, small } = KINDS[kind];
      const size = pictureSize(bytes);
      if (!size) throw new HttpError(400, "Use a JPEG, PNG or WebP photo.");
      if (size.width * size.height > MAX_PIXELS) throw new HttpError(400, "That photo has too many pixels. Make it smaller first.");
      if (size.width < small[0] || size.height < small[1]) throw new HttpError(400, `That photo is too small. It must be at least ${small[0]} by ${small[1]} pixels.`);
      // The page pads photos to this shape before sending them, so a mismatch is not something a person can cause there.
      if (Math.abs(size.width / size.height - large[0] / large[1]) > 0.005) throw new HttpError(400, `The photo must have the shape of ${large[0]} by ${large[1]} pixels.`);

      const id = `${kind}-${randomBytes(16).toString("hex")}`;
      mkdirSync(path.join(dir, id), { recursive: true });
      forgetOld();
      const source = path.join(dir, id, "source");
      try {
        writeFileSync(source, bytes);
        await encode(source, file(id, "large"), large);
        await encode(source, file(id, "small"), small);
      } catch (error) {
        rmSync(path.join(dir, id), { recursive: true, force: true });
        throw error;
      }
      rmSync(source);
      return id;
    },

    has: (id, kind) => UPLOAD.test(id) && id.startsWith(`${kind}-`) && existsSync(file(id, "small")),
    preview: (id) => (UPLOAD.test(id) && existsSync(file(id, "small")) ? readFileSync(file(id, "small")) : null),

    /** Copies a prepared photo into the site under its final name. */
    place(id, kind, repoDir, base) {
      if (!this.has(id, kind)) throw new HttpError(400, "A new photo is no longer on the server. Choose it again.");
      const [large, small] = photoFiles(kind, base).map((name) => path.join(repoDir, name));
      mkdirSync(path.dirname(large), { recursive: true });
      copyFileSync(file(id, "large"), large);
      if (small) copyFileSync(file(id, "small"), small);
    },
  };
}

/** The files of a photo, relative to the repo root: the large one and, unless there is only one, the small one. */
export function photoFiles(kind, base) {
  const { folder, small, single } = KINDS[kind];
  return [`${folder}/${base}.webp`, ...(single ? [] : [`${folder}/${base}-${small[0]}.webp`])];
}

/** The small file of a photo already on the site, for previews in the admin. */
export function sitePhoto(repoDir, kind, base) {
  if (!["product", "box"].includes(kind) || !SLUG.test(base)) return null;
  try { return readFileSync(path.join(repoDir, photoFiles(kind, base)[1])); } catch { return null; }
}

/** A picture of a post that is already in the site's files. */
export function postPhoto(repoDir, slug, name) {
  if (!SLUG.test(slug) || !/^[\w-]+$/.test(name)) return null;
  try { return readFileSync(path.join(repoDir, KINDS.blog.folder, slug, `${name}.webp`)); } catch { return null; }
}
