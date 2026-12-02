/**
 * Admin search over people: accent- and case-insensitive, word by word.
 *
 * "megyeri zoltan" has to find "Megyeri Zoltán", and "Zoltán Megyeri" too:
 * the search is split into words and every word must match somewhere (a
 * name field, an e-mail, an employee ID…). Each word becomes a regex in which
 * every letter also matches its accented forms, so the stored text needs no
 * normalized copy. A word that reads as a registration number ("WT50HNEG",
 * "wt50-hneg") also matches that number exactly.
 *
 * Pure and dependency-free: the Mongo query builders (@tbook/db) and the
 * services that explain *which* guest matched share it.
 */

const ACCENTS: Record<string, string> = {
  a: "aáàâäãåą",
  c: "cčçć",
  e: "eéèêëěę",
  i: "iíìîï",
  n: "nñń",
  o: "oóòôöőõø",
  s: "sšś",
  u: "uúùûüűů",
  y: "yý",
  z: "zžźż",
};

/** Lower-cases and strips accents: "Megyeri ZOLTÁN" → "megyeri zoltan". */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ø/g, "o")
    .toLowerCase();
}

function escapeRegexChar(char: string): string {
  return /[.*+?^${}()|[\]\\/-]/.test(char) ? `\\${char}` : char;
}

/** The regex source for one word: every letter also matches its accented and upper-case forms. */
export function accentInsensitivePattern(word: string): string {
  let out = "";
  for (const char of foldSearchText(word)) {
    const variants = ACCENTS[char];
    out += variants ? `[${variants}${variants.toUpperCase()}]` : escapeRegexChar(char);
  }
  return out;
}

/** "wt50 hneg", "WT50HNEG" → "WT50-HNEG"; "" when the text can't be a registration number. Same alphabet as @tbook/domain's normalizeRegistrationNumber. */
function asRegistrationNumber(raw: string): string {
  const compact = raw.toUpperCase().replace(/[\s-]+/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (!/^[0-9A-HJKMNP-TV-Z]{8}$/.test(compact)) return "";
  return `${compact.slice(0, 4)}-${compact.slice(4)}`;
}

export interface SearchWord {
  /** Case-insensitive regex matching the word anywhere, accents ignored. */
  regex: RegExp;
  /** The word as a registration number ("WT50-HNEG"), or null. */
  registrationNumber: string | null;
  /** The word as a number when it is all digits ("64000269"), else null. */
  number: number | null;
}

export interface ParsedSearch {
  words: SearchWord[];
  /** The whole search read as one registration number when it was typed with a space ("wt50 hneg"), else null. */
  spacedRegistrationNumber: string | null;
}

/** Splits a search into words (empty for a blank search). */
export function parseSearch(search: string | null | undefined): ParsedSearch {
  const text = (search ?? "").trim();
  if (!text) return { words: [], spacedRegistrationNumber: null };
  const words = text.split(/\s+/).filter(Boolean).map((word) => ({
    regex: new RegExp(accentInsensitivePattern(word), "i"),
    registrationNumber: asRegistrationNumber(word) || null,
    number: /^\d{1,15}$/.test(word) ? Number(word) : null,
  }));
  return { words, spacedRegistrationNumber: words.length > 1 ? asRegistrationNumber(text) || null : null };
}

/**
 * Mongo filter: every word matches at least one of `paths` or
 * `registrationNumberPaths` (which also match the word's exact
 * registration-number form). Returns null for an empty search.
 */
export function buildWordSearchFilter(
  search: string | null | undefined,
  paths: string[],
  registrationNumberPaths: string[] = [],
): Record<string, unknown> | null {
  const { words, spacedRegistrationNumber } = parseSearch(search);
  if (words.length === 0 || paths.length + registrationNumberPaths.length === 0) return null;
  const allWords = {
    $and: words.map((word) => ({
      $or: [
        ...[...paths, ...registrationNumberPaths].map((path) => ({ [path]: word.regex })),
        ...(word.registrationNumber ? registrationNumberPaths.map((path) => ({ [path]: word.registrationNumber })) : []),
        // An answer stored as a number (an employee ID from a spreadsheet import) can't match a regex.
        ...(word.number !== null ? paths.map((path) => ({ [path]: word.number })) : []),
      ],
    })),
  };
  if (!spacedRegistrationNumber || registrationNumberPaths.length === 0) return allWords;
  return { $or: [allWords, ...registrationNumberPaths.map((path) => ({ [path]: spacedRegistrationNumber }))] };
}

/** True when every word of `search` is found in at least one of `texts` (accents and case ignored). */
export function textMatchesSearch(texts: Array<string | number | null | undefined>, search: string | null | undefined): boolean {
  const { words, spacedRegistrationNumber } = parseSearch(search);
  if (words.length === 0) return false;
  const values = texts.filter((value) => value !== null && value !== undefined && String(value) !== "").map(String);
  if (spacedRegistrationNumber && values.some((value) => value.toUpperCase() === spacedRegistrationNumber)) return true;
  return words.every((word) => values.some((value) => word.regex.test(value) || (word.registrationNumber !== null && value.toUpperCase() === word.registrationNumber)));
}
