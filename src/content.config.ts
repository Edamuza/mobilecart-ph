import { existsSync } from "node:fs";
import { defineCollection } from "astro:content";
import { file } from "astro/loaders";
import { z } from "astro/zod";
import productSchema from "../data/schema/product.schema.json";
import { schemaProblems } from "../tools/site-build/lib/schema.mjs";
import { checkCatalog } from "./lib/catalog.mjs";

// Keep each ordered document together, including its defaults or summary.
function documentLoader(path: string, parser = JSON.parse) {
  // Astro's file loader logs a missing file and continues. An absent catalog must fail.
  if (!existsSync(path)) throw new Error(`Missing ${path}`);
  return file(path, { parser: (text) => ({ site: parser(text) }) });
}

const products = defineCollection({
  loader: documentLoader("data/products.json"),
  // Reuse the admin's JSON Schema rules, including strict keys and vetted inline HTML.
  schema: z.unknown().superRefine((data, ctx) => {
    const report = (message: string) => ctx.addIssue({ code: "custom", message });
    const errors = schemaProblems(data, productSchema);
    if (errors.length) errors.forEach(report);
    else checkCatalog(data, report);
  }),
});

const text = z.string().refine((s) => s.trim().length > 0);
const date = z.union([z.iso.date(), z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]);
const https = z.url({ protocol: /^https$/ });
const review = z.looseObject({
  id: z.string().regex(/^[a-z0-9-]{3,80}$/),
  source: z.enum(["google", "facebook", "link", "web"]),
  platform: z.enum(["google", "facebook"]).optional(),
  author: text,
  text,
  date,
  rating: z.int().min(1).max(5).nullish(),
  recommends: z.boolean().nullish(),
  hidden: z.boolean(),
  order: z.int(),
  pages: z.array(z.string().regex(/^(\*|[a-z0-9]+(-[a-z0-9]+)*)$/)),
}).refine((r) => r.rating != null || r.recommends != null, "Missing rating or recommendation");

const reviews = defineCollection({
  loader: existsSync("data/reviews.json")
    ? documentLoader("data/reviews.json")
    : documentLoader("data/products.json", (raw) => JSON.parse(raw).reviews),
  schema: z.object({
    summary: z.object({
      rating: z.number().min(0).max(5),
      count: z.int().nonnegative(),
      as_of: date,
      read_url: https,
      write_url: https,
    }),
    reviews: z.array(review).refine(
      (items) => new Set(items.map((r) => r.id)).size === items.length,
      "Duplicate review ID",
    ),
  }),
});

export const collections = { products, reviews };
