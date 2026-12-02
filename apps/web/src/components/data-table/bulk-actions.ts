import type { ReactNode } from "react";
import type { BulkActionOption, BulkActionResult, ColumnDef, DataTableBulkAction } from "./types";

/**
 * Bulk actions on selected rows (tCrm template 1.2.0, docs/07-datatable.md §6;
 * ported from recplus).
 */

/** Value sent to `onBulkSet` to empty the column (select-filter columns only). */
export const BULK_CLEAR_VALUE = "__clear__";

export interface ResolvedBulkAction {
  key: string;
  label: string;
  icon?: ReactNode;
  options?: BulkActionOption[];
  confirm?: string;
  run: (keys: string[], value?: string) => Promise<BulkActionResult>;
}

/**
 * The bulk bar's actions for the selected rows: the explicit `bulkActions`
 * (their `options` resolved against the selected rows) plus one
 * "Change <label>" action per `bulkEditable` column when `onBulkSet` is given.
 * Actions whose option list ends up empty are dropped.
 */
export function resolveBulkActions<T>(
  columns: Array<ColumnDef<T>>,
  bulkActions: Array<DataTableBulkAction<T>> | undefined,
  onBulkSet: ((columnKey: string, keys: string[], value: string) => Promise<BulkActionResult>) | undefined,
  selectedRows: T[],
): ResolvedBulkAction[] {
  const out: ResolvedBulkAction[] = [];
  for (const action of bulkActions ?? []) {
    const options = typeof action.options === "function" ? action.options(selectedRows) : action.options;
    if (options && options.length === 0) continue;
    out.push({ key: action.key, label: action.label, icon: action.icon, options, confirm: action.confirm, run: action.run });
  }
  if (onBulkSet) {
    for (const column of columns) {
      const values = column.bulkOptions ?? column.enumValues;
      if (!column.bulkEditable || !values?.length) continue;
      // Select-filter columns hold optional free values: allow emptying them.
      const options = column.filterVariant === "select" && column.type !== "enum" ? [{ value: BULK_CLEAR_VALUE, label: "(empty)" }, ...values] : values;
      out.push({
        key: `set:${column.key}`,
        label: `Change ${column.label || column.columnPickerLabel || column.key}`,
        options,
        run: (keys, value) => onBulkSet(column.key, keys, value ?? ""),
      });
    }
  }
  return out;
}

/** The confirmation text, `{n}` replaced by the number of selected rows. */
export function bulkConfirmText(template: string | undefined, n: number, label: string, optionLabel?: string): string {
  if (template) return template.replaceAll("{n}", String(n));
  return `${n} selected ${n === 1 ? "row" : "rows"}: ${label}${optionLabel ? ` → ${optionLabel}` : ""}. Continue?`;
}

/** How many rows a result says went through. */
export function bulkDoneCount(result: BulkActionResult, selected: number): number {
  return result.done ?? (result.ok ? selected : 0);
}
