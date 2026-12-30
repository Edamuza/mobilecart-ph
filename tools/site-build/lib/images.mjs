// Pictures are named in the data by their base name; the files, their sizes and
// their srcset come from the naming convention and the files themselves.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const KINDS = {
  product: { folder: "assets/images/products", small: "680" },
  box: { folder: "assets/images/pdp/box", small: "560" },
};

/** Width and height from a WebP file's header. */
function webpSize(file) {
  const bytes = readFileSync(file);
  switch (bytes.toString("latin1", 12, 16)) {
    case "VP8 ":
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    case "VP8L": {
      const bits = bytes.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    case "VP8X":
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    default:
      throw new Error("not a WebP file");
  }
}

export class Images {
  #root;
  #sizes = new Map();

  constructor(root) {
    this.#root = root;
  }

  /** Size of a WebP at a path relative to the web root this was made for. Throws a readable error when it is missing or not WebP. */
  size(path) {
    if (!this.#sizes.has(path)) {
      try {
        this.#sizes.set(path, webpSize(join(this.#root, path)));
      } catch (error) {
        throw new Error(error.code === "ENOENT" ? `image file ${path} does not exist` : `image file ${path} cannot be read: ${error.message}`);
      }
    }
    return this.#sizes.get(path);
  }

  /** The large and small file of a picture, with their sizes. `kind` is "product" or "box". */
  get(kind, base) {
    const { folder, small } = KINDS[kind];
    const path = `${folder}/${base}.webp`;
    const smallPath = `${folder}/${base}-${small}.webp`;
    return { path, ...this.size(path), smallPath, smallWidth: this.size(smallPath).width };
  }
}
