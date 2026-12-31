import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import optimize from "./src/integrations/optimize.mjs";

// Astro copies public/ wholesale, including photos belonging to unpublished posts.
const blogImages = {
  name: "blog-images",
  hooks: {
    "astro:build:done"({ dir }) {
      const output = fileURLToPath(dir);
      const images = join(output, "assets/images/blog");
      if (!existsSync(images)) return;
      for (const entry of readdirSync(images, { withFileTypes: true })) {
        if (entry.isDirectory() && !existsSync(join(output, "blog", entry.name, "index.html"))) {
          rmSync(join(images, entry.name), { recursive: true });
        }
      }
    },
  },
};

export default defineConfig({
  site: "https://mobilecart.ph",
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  outDir: "dist",
  integrations: [blogImages, optimize({ inlineCss: false })],
});
