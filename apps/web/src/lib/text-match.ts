/**
 * Forgiving text matching (tCrm template, docs/07-datatable.md §8b), used by
 * `SearchSelect`:
 * - the input is split into terms on spaces, `;` and `,` — every term has to
 *   match, in any order ("kovacs arp" finds "Kovács Árpád");
 * - a term is a fragment, not a whole word, and ignores case and Hungarian
 *   accents ("szerzodes" finds "szerződés").
 */

const GROUPS = ["aáàâä", "eéèêë", "iíìîï", "oóòôöő", "uúùûüű", "cç", "nñ"];

const FOLD = new Map<string, string>();
for (const group of GROUPS) for (const ch of group) FOLD.set(ch, group[0]!);

/** Lower-cases and strips accents: `Hungária` → `hungaria`. */
export function foldText(value: string): string {
  let out = "";
  for (const ch of value.toLowerCase()) out += FOLD.get(ch) ?? ch;
  return out;
}

/** The terms of a free-text input; empty when it holds none. */
export function searchTerms(input: string): string[] {
  return input
    .split(/[\s;,]+/)
    .map((term) => term.trim())
    .filter(Boolean);
}

/** True when every term occurs in `hay` (accent- and case-insensitive). */
export function matchesTerms(hay: string, terms: string[]): boolean {
  const folded = foldText(hay);
  return terms.every((term) => folded.includes(foldText(term)));
}
