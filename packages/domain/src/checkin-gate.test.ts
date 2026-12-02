import { describe, expect, it } from "vitest";
import { normalizeGate, parseGateList } from "./checkin-gate";

describe("normalizeGate", () => {
  it("trims, collapses spaces and upper-cases", () => {
    expect(normalizeGate("  a ")).toBe("A");
    expect(normalizeGate("bal   oldal")).toBe("BAL OLDAL");
    expect(normalizeGate("északi")).toBe("ÉSZAKI");
  });
  it("treats empty and non-strings as no gate", () => {
    expect(normalizeGate("   ")).toBeNull();
    expect(normalizeGate(null)).toBeNull();
    expect(normalizeGate(3)).toBeNull();
  });
  it("caps the length", () => {
    expect(normalizeGate("x".repeat(100))).toHaveLength(40);
  });
});

describe("parseGateList", () => {
  it("splits on commas, semicolons and lines, dropping blanks and repeats", () => {
    expect(parseGateList("A, b; ,a\nC")).toEqual(["A", "B", "C"]);
    expect(parseGateList("")).toEqual([]);
    expect(parseGateList(undefined)).toEqual([]);
  });
});
