import { describe, expect, it } from "vitest";
import { accentInsensitivePattern, buildWordSearchFilter, foldSearchText, parseSearch, textMatchesSearch } from "./search-text";

describe("search text", () => {
  it("folds accents and case", () => {
    expect(foldSearchText("Megyeri ZOLTÁN Őrös Űrhajós")).toBe("megyeri zoltan oros urhajos");
  });

  it("matches a name with or without its accents, in any word order", () => {
    const person = ["Megyeri Zoltán"];
    for (const search of ["Megyeri", "megyeri zoltan", "MEGYERI ZOLTÁN", "zoltán megyeri", "zolt"]) {
      expect(textMatchesSearch(person, search), search).toBe(true);
    }
    expect(textMatchesSearch(person, "megyeri péter")).toBe(false);
    expect(textMatchesSearch(["Öröm Ödön"], "orom odon")).toBe(true);
    expect(textMatchesSearch(["Kőszegi Győző"], "koszegi gyozo")).toBe(true);
  });

  it("lets each word match a different field of the same person", () => {
    expect(textMatchesSearch(["Megyeri", "Zoltán", "megyeri.zoltan@mvm.hu"], "zoltan megyeri")).toBe(true);
    expect(textMatchesSearch(["Megyeri", "Zoltán", "64000269"], "64000269")).toBe(true);
    expect(textMatchesSearch(["megyeri.zoltan@mvm.hu"], "megyeri.zoltan@mvm.hu")).toBe(true);
  });

  it("reads a registration number typed without its dash, in lower case or with a space", () => {
    expect(textMatchesSearch(["WT50-HNEG"], "WT50-HNEG")).toBe(true);
    expect(textMatchesSearch(["WT50-HNEG"], "wt50hneg")).toBe(true);
    expect(textMatchesSearch(["WT50-HNEG"], "wt50 hneg")).toBe(true);
    expect(textMatchesSearch(["PTS2-Y0XG"], "WT50-HNEG")).toBe(false);
  });

  it("treats regex metacharacters as literals", () => {
    expect(textMatchesSearch(["AXB"], "A.B")).toBe(false);
    expect(textMatchesSearch(["A.B"], "A.B")).toBe(true);
    expect(() => new RegExp(accentInsensitivePattern("(*[?"))).not.toThrow();
  });

  it("an empty search matches nothing and builds no filter", () => {
    expect(textMatchesSearch(["x"], "  ")).toBe(false);
    expect(parseSearch("").words).toEqual([]);
    expect(buildWordSearchFilter(" ", ["name"])).toBeNull();
  });

  it("builds one $or per word, with the exact registration number on registration paths", () => {
    const filter = buildWordSearchFilter("Megyeri wt50hneg", ["name"], ["registrationNumber"]) as { $and: Array<{ $or: unknown[] }> };
    expect(filter.$and).toHaveLength(2);
    expect(filter.$and[0]!.$or).toHaveLength(2);
    expect(filter.$and[1]!.$or).toContainEqual({ registrationNumber: "WT50-HNEG" });
  });
});
