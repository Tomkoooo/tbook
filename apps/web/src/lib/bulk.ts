import { BULK_CLEAR_VALUE } from "../components/data-table/bulk-actions";
import type { BulkActionResult } from "../components/data-table/types";

/**
 * Server side of DataTable bulk actions (tCrm template 1.2.0,
 * docs/07-datatable.md §6). A bulk action is the single-row action run once
 * per selected row, so each row keeps its own permission check, rules, history
 * and e-mails. Use it from the server action a `bulkActions[].run` /
 * `onBulkSet` calls:
 *
 *   return runBulk(keys, (id) => cancelBookingAction(id));
 */

/** One bulk request never touches more rows than this (a runaway select-all guard). */
export const BULK_MAX = 200;

export type BulkStep = { ok: boolean; message?: string };

/**
 * Runs `step` on every key, one after the other. Counts the rows that went
 * through and keeps the first failure message to say why the rest did not.
 */
export async function runBulk(keys: string[], step: (key: string) => Promise<BulkStep>): Promise<BulkActionResult> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return { ok: false, done: 0, message: "No rows selected." };
  if (unique.length > BULK_MAX) return { ok: false, done: 0, message: `At most ${BULK_MAX} rows can be changed at once.` };
  let done = 0;
  let firstError: string | undefined;
  for (const key of unique) {
    try {
      const result = await step(key);
      if (result.ok) done++;
      else firstError ??= result.message;
    } catch (error) {
      firstError ??= error instanceof Error ? error.message : "Unknown error";
    }
  }
  const failed = unique.length - done;
  if (failed === 0) return { ok: true, done, message: `${done} ${done === 1 ? "row" : "rows"} changed.` };
  return { ok: done > 0, done, message: `${done} changed, ${failed} failed${firstError ? `: ${firstError}` : "."}` };
}

/** Longest value a bulk set accepts. */
const BULK_VALUE_MAX = 300;

/**
 * The value a bulk set request carries: trimmed text, `""` for the "(empty)"
 * option, or `null` when it is missing, not text or too long (reject the
 * request then).
 */
export function bulkValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value === BULK_CLEAR_VALUE) return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > BULK_VALUE_MAX) return null;
  return trimmed;
}
