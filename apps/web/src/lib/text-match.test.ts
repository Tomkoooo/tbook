import { describe, expect, it } from "vitest";
import { foldText, matchesTerms, searchTerms } from "./text-match";

describe("text-match", () => {
  it("folds case and Hungarian accents", () => {
    expect(foldText("Hungária ŐSZ")).toBe("hungaria osz");
  });

  it("splits terms on spaces, commas and semicolons", () => {
    expect(searchTerms("  a, b;c  ")).toEqual(["a", "b", "c"]);
    expect(searchTerms("   ")).toEqual([]);
  });

  it("needs every term, in any order, as a fragment", () => {
    expect(matchesTerms("Kovács Árpád", searchTerms("arp kov"))).toBe(true);
    expect(matchesTerms("Kovács Árpád", searchTerms("arp nagy"))).toBe(false);
  });
});
