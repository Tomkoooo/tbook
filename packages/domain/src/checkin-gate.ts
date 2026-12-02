/**
 * Entrances ("Bejárat") at a venue with several doors. A door device picks
 * its entrance once; each check-in records it on the voucher, and each
 * check-in display can show only its own entrance's arrivals.
 *
 * Gates are short labels set by the organizer ("A", "B", "Bal oldal").
 * They are compared after normalising (trimmed, single spaces, upper-case,
 * at most 40 characters), so "a" typed into a display link still means "A".
 */

export const MAX_GATE_LENGTH = 40;

/** A gate label as stored and compared, or null for "no gate". */
export function normalizeGate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().replace(/\s+/g, " ").slice(0, MAX_GATE_LENGTH).trim().toLocaleUpperCase("hu-HU");
  return value || null;
}

/** The organizer's gate list ("A, B" or one per line) → distinct normalised gates, in order. */
export function parseGateList(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const gates: string[] = [];
  for (const part of raw.split(/[,;\n]/)) {
    const gate = normalizeGate(part);
    if (gate && !gates.includes(gate)) gates.push(gate);
  }
  return gates.slice(0, 20);
}
