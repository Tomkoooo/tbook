import { describe, expect, it } from "vitest";
import { BULK_MAX, bulkValue, runBulk } from "./bulk";

describe("runBulk", () => {
  it("runs each key once and counts the rows that went through", async () => {
    const seen: string[] = [];
    const result = await runBulk(["a", "b", "a"], async (key) => {
      seen.push(key);
      return { ok: true };
    });
    expect(result).toMatchObject({ ok: true, done: 2, message: "2 rows changed." });
    expect(seen).toEqual(["a", "b"]);
  });

  it("reports a partial run with the first failure", async () => {
    const result = await runBulk(["a", "b", "c"], async (key) => (key === "a" ? { ok: true } : { ok: false, message: "Not allowed" }));
    expect(result).toMatchObject({ ok: true, done: 1 });
    expect(result.message).toBe("1 changed, 2 failed: Not allowed");
  });

  it("is not ok when nothing went through, also on a thrown error", async () => {
    const result = await runBulk(["a"], async () => {
      throw new Error("boom");
    });
    expect(result).toMatchObject({ ok: false, done: 0 });
    expect(result.message).toContain("boom");
  });

  it("rejects an empty or oversized selection without calling the step", async () => {
    let calls = 0;
    const step = async () => {
      calls++;
      return { ok: true };
    };
    expect((await runBulk([], step)).ok).toBe(false);
    const many = Array.from({ length: BULK_MAX + 1 }, (_, index) => String(index));
    expect((await runBulk(many, step)).ok).toBe(false);
    expect(calls).toBe(0);
  });
});

describe("bulkValue", () => {
  it("maps the clear option to an empty string", () => {
    expect(bulkValue("__clear__")).toBe("");
  });
  it("trims text and rejects empty, non-text and over-long values", () => {
    expect(bulkValue("  vip ")).toBe("vip");
    expect(bulkValue("   ")).toBeNull();
    expect(bulkValue(3)).toBeNull();
    expect(bulkValue("x".repeat(301))).toBeNull();
  });
});
