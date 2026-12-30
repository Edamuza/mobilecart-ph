/* Two people changed the same thing. Fields only one of them touched are
   combined; for the rest, the second person has to choose. */
import { isDeepStrictEqual } from "node:util";

const pick = (item, keys) => keys.map((key) => item[key]);

/** A field in words, one line per item. */
export function lines(value, read = String) {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.map((item) => (item && typeof item === "object" ? Object.values(item).flatMap((v) => lines(v, read)).join(", ") : lines(item, read).join(", ")));
  if (typeof value === "object") return Object.values(value).flatMap((v) => lines(v, read));
  return [read(String(value))];
}

/**
 * labels: field -> name for people. together: [[name, fields]] that only make sense as one.
 * ignored: fields left out of the comparison. describe(item, fields): the fields in lines of words.
 */
export function createMerge({ labels, together = [], ignored = [], describe }) {
  function groups(...items) {
    const rest = new Set(items.flatMap(Object.keys));
    for (const key of [...ignored, ...together.flatMap(([, keys]) => keys)]) rest.delete(key);
    return [...together, ...[...rest].map((key) => [labels[key] ?? key, [key]])];
  }
  return {
    /**
     * What saving `mine` would undo: fields that changed from `was` to `theirs` and that `mine` has differently.
     * Returns [{ label, theirs, mine }], the last two with only the lines that differ.
     */
    undone: (was, mine, theirs) => groups(was, mine, theirs)
      .filter(([, keys]) => !isDeepStrictEqual(pick(was, keys), pick(theirs, keys)) && !isDeepStrictEqual(pick(mine, keys), pick(theirs, keys)))
      .map(([label, keys]) => {
        const [a, b] = [describe(theirs, keys), describe(mine, keys)];
        const only = (list, other) => list.filter((line) => !other.includes(line));
        const sameLines = !only(a, b).length && !only(b, a).length;
        return sameLines ? { label, theirs: a, mine: b } : { label, theirs: only(a, b), mine: only(b, a) };
      }),

    /**
     * `mine` was made from `was`, but the site now has `theirs`. Returns `theirs` with my changes put in, taken from
     * `source`, and `kept`: the names of the fields where their change was taken over.
     */
    combine(was, mine, theirs, source = mine) {
      const item = structuredClone(theirs);
      const kept = [];
      for (const [label, keys] of groups(was, mine, theirs)) {
        if (isDeepStrictEqual(pick(mine, keys), pick(was, keys))) {
          if (!isDeepStrictEqual(pick(theirs, keys), pick(was, keys))) kept.push(label);
          continue;
        }
        for (const key of keys) {
          if (source[key] === undefined) delete item[key];
          else item[key] = structuredClone(source[key]);
        }
      }
      return { item, kept };
    },
  };
}
