import { describe, expect, it } from "vitest";
import { BULK_CLEAR_VALUE, bulkConfirmText, bulkDoneCount, resolveBulkActions } from "./bulk-actions";
import type { ColumnDef, DataTableBulkAction } from "./types";

type Row = { _id: string; status: string; tag: string; note: string };

const columns: ColumnDef<Row>[] = [
  { key: "status", label: "Status", type: "enum", enumValues: [{ value: "paid", label: "Paid" }, { value: "pending", label: "Pending" }], bulkEditable: true },
  { key: "tag", label: "Tag", filterVariant: "select", enumValues: [{ value: "vip", label: "VIP" }], bulkEditable: true },
  { key: "note", label: "Note" },
];

const ok = async () => ({ ok: true });

describe("resolveBulkActions", () => {
  it("returns nothing without actions or onBulkSet", () => {
    expect(resolveBulkActions(columns, undefined, undefined, [])).toEqual([]);
  });

  it("adds one Change action per bulkEditable column, with (empty) for select-filter columns", async () => {
    const calls: Array<[string, string[], string]> = [];
    const actions = resolveBulkActions(columns, undefined, async (key, keys, value) => (calls.push([key, keys, value]), { ok: true }), []);
    expect(actions.map((action) => action.label)).toEqual(["Change Status", "Change Tag"]);
    expect(actions[0]!.options!.map((option) => option.value)).toEqual(["paid", "pending"]);
    expect(actions[1]!.options![0]!.value).toBe(BULK_CLEAR_VALUE);
    await actions[0]!.run(["a", "b"], "paid");
    expect(calls).toEqual([["status", ["a", "b"], "paid"]]);
  });

  it("resolves option functions against the selected rows and drops empty ones", () => {
    const bulk: DataTableBulkAction<Row>[] = [
      { key: "tagged", label: "Set tag", options: (rows) => rows.map((row) => ({ value: row.tag, label: row.tag })), run: ok },
      { key: "none", label: "Nothing to pick", options: [], run: ok },
      { key: "cancel", label: "Cancel", run: ok },
    ];
    const actions = resolveBulkActions(columns, bulk, undefined, [{ _id: "1", status: "paid", tag: "vip", note: "" }]);
    expect(actions.map((action) => action.key)).toEqual(["tagged", "cancel"]);
    expect(actions[0]!.options).toEqual([{ value: "vip", label: "vip" }]);
    expect(actions[1]!.options).toBeUndefined();
  });
});

describe("bulkConfirmText / bulkDoneCount", () => {
  it("fills in the count", () => {
    expect(bulkConfirmText("Cancel {n} bookings?", 3, "Cancel")).toBe("Cancel 3 bookings?");
    expect(bulkConfirmText(undefined, 1, "Change Status", "Paid")).toBe("1 selected row: Change Status → Paid. Continue?");
    expect(bulkConfirmText(undefined, 2, "Cancel")).toBe("2 selected rows: Cancel. Continue?");
  });

  it("counts done rows", () => {
    expect(bulkDoneCount({ ok: true }, 4)).toBe(4);
    expect(bulkDoneCount({ ok: false }, 4)).toBe(0);
    expect(bulkDoneCount({ ok: true, done: 2 }, 4)).toBe(2);
  });
});
