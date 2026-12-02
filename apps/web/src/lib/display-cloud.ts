/**
 * Sizing of the check-in display's name cloud: every name in one font size,
 * as large as fits the area, but never below a readable minimum. When even
 * the minimum can't hold everyone, only the newest names are shown (the
 * oldest drop off the back), so 900 guests never turn into unreadable dust
 * or overflow the screen. Pure, so it is unit-tested and cheap per render.
 */

/** Area one character takes, in em²: ~0.58em wide (bold sans average) × 1.5em line. */
const CHAR_AREA_EM2 = 0.58 * 1.5;
/** Room between names, in characters' worth. */
const GAP_CHARS = 2;
/** Share of the area the text may fill (word wrapping wastes the rest). */
const FILL = 0.78;

export interface CloudSizeInput {
  width: number;
  height: number;
  /** Name lengths, oldest first. */
  lengths: readonly number[];
  minPx: number;
  maxPx: number;
}

export interface CloudSize {
  fontPx: number;
  /** How many of the newest names are shown. */
  visible: number;
}

export function cloudSize({ width, height, lengths, minPx, maxPx }: CloudSizeInput): CloudSize {
  const room = Math.max(0, width * height * FILL);
  if (!lengths.length || room === 0) return { fontPx: maxPx, visible: lengths.length };
  const fits = (chars: number) => Math.sqrt(room / (chars * CHAR_AREA_EM2));
  let chars = 0;
  for (const length of lengths) chars += length + GAP_CHARS;
  const ideal = fits(chars);
  if (ideal >= minPx) return { fontPx: quantize(Math.min(maxPx, ideal)), visible: lengths.length };
  // Too many for the minimum size: take the newest ones while they still fit.
  const budget = room / (minPx * minPx * CHAR_AREA_EM2);
  let used = 0;
  let visible = 0;
  for (let i = lengths.length - 1; i >= 0; i -= 1) {
    used += lengths[i]! + GAP_CHARS;
    if (used > budget) break;
    visible += 1;
  }
  return { fontPx: quantize(minPx), visible };
}

/** Half-pixel steps, so one more name doesn't reflow the cloud by a hair every time. */
function quantize(px: number): number {
  return Math.floor(px * 2) / 2;
}

/** A stable pseudo-random rank for an id (FNV-1a), so names are scattered but don't jump between renders. */
export function scatterRank(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
