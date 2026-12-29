import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://mobilecart.ph",
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  outDir: "dist",
});
