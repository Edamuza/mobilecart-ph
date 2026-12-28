// A validator for the part of JSON Schema that data/schema/product.schema.json
// uses, so the schema is the only place the field rules are written down. An
// unknown keyword is an error: a rule is never skipped silently.
import { inlineHtmlProblem } from "./html.mjs";

const ANNOTATIONS = new Set(["$schema", "$id", "$defs", "title", "description", "examples", "default"]);
const FORMATS = {
  "inline-html": inlineHtmlProblem,
  date: (value) => {
    const date = new Date(`${value}T00:00:00Z`);
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value);
    return valid ? null : "must be a date like 2026-12-28";
  },
};

const typeOf = (value) => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return Number.isInteger(value) ? "integer" : typeof value;
};

const CHECKS = {
  type: (types, value) => {
    const allowed = [types].flat();
    const actual = typeOf(value);
    return allowed.includes(actual) || (actual === "integer" && allowed.includes("number"))
      ? [] : [`must be ${allowed.join(" or ")}, not ${actual}`];
  },
  const: (expected, value) => (value === expected ? [] : [`must be ${JSON.stringify(expected)}`]),
  enum: (options, value) => (options.includes(value) ? [] : [`must be one of ${options.join(", ")}`]),
  pattern: (pattern, value) => (typeof value !== "string" || new RegExp(pattern, "u").test(value) ? [] : [`${JSON.stringify(value)} does not match ${pattern}`]),
  minLength: (min, value) => (typeof value !== "string" || value.trim().length >= min ? [] : ["must not be empty"]),
  minItems: (min, value) => (!Array.isArray(value) || value.length >= min ? [] : [`needs at least ${min} item(s)`]),
  minimum: (min, value) => (typeof value !== "number" || value >= min ? [] : [`must be ${min} or more`]),
  format: (name, value) => {
    if (typeof value !== "string") return [];
    if (!Object.hasOwn(FORMATS, name)) throw new Error(`schema format ${name} is not supported`);
    const problem = FORMATS[name](value);
    return problem ? [problem] : [];
  },
  required: (names, value) =>
    typeOf(value) === "object" ? names.filter((name) => !Object.hasOwn(value, name)).map((name) => `is missing "${name}"`) : [],
};

/** Every way `value` breaks `schema`, as "path: message". Local $refs resolve against `rootSchema`. */
export function schemaProblems(value, schema, rootSchema = schema, path = "") {
  const problems = [];
  const report = (messages) => problems.push(...messages.map((message) => `${path || "file"}: ${message}`));
  const child = (item, itemSchema, key) => problems.push(...schemaProblems(item, itemSchema, rootSchema, path + key));
  const isObject = typeOf(value) === "object";

  for (const [keyword, rule] of Object.entries(schema)) {
    if (ANNOTATIONS.has(keyword)) continue;
    if (keyword === "$ref") {
      const target = rule.replace(/^#\//, "").split("/").reduce((node, key) => node?.[key], rootSchema);
      if (!target) throw new Error(`schema reference ${rule} does not resolve`);
      child(value, target, "");
    } else if (keyword === "anyOf") {
      const attempts = rule.map((option) => schemaProblems(value, option, rootSchema, path));
      if (!attempts.some((found) => !found.length)) problems.push(...attempts.sort((a, b) => a.length - b.length)[0]);
    } else if (keyword === "properties") {
      if (isObject) for (const [name, rules] of Object.entries(rule)) if (Object.hasOwn(value, name)) child(value[name], rules, `${path && "."}${name}`);
    } else if (keyword === "additionalProperties") {
      if (rule !== false) throw new Error("schema: only additionalProperties: false is supported");
      if (isObject) report(Object.keys(value).filter((name) => !Object.hasOwn(schema.properties, name)).map((name) => `has an unknown field "${name}"`));
    } else if (keyword === "items") {
      if (Array.isArray(value)) value.forEach((item, index) => child(item, rule, `[${index}]`));
    } else if (Object.hasOwn(CHECKS, keyword)) {
      report(CHECKS[keyword](rule, value));
    } else {
      throw new Error(`schema keyword ${keyword} is not supported`);
    }
  }
  return problems;
}
