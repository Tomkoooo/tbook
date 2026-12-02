import { describe, expect, it } from "vitest";
import { cloudSize, scatterRank } from "./display-cloud";

const names = (count: number, length = 20) => Array.from({ length: count }, () => length);

describe("cloudSize", () => {
  it("uses the largest size for a few names", () => {
    expect(cloudSize({ width: 1920, height: 700, lengths: names(5), minPx: 9, maxPx: 36 })).toEqual({ fontPx: 36, visible: 5 });
  });

  it("shrinks the font as names are added, all still shown", () => {
    const some = cloudSize({ width: 1920, height: 700, lengths: names(100), minPx: 9, maxPx: 36 });
    const more = cloudSize({ width: 1920, height: 700, lengths: names(300), minPx: 9, maxPx: 36 });
    expect(more.fontPx).toBeLessThan(some.fontPx);
    expect(more.fontPx).toBeGreaterThanOrEqual(9);
    expect(more.visible).toBe(300);
  });

  it("keeps the minimum size and shows only the newest names when ~900 don't fit", () => {
    const size = cloudSize({ width: 1920, height: 700, lengths: names(900, 22), minPx: 9.2, maxPx: 36 });
    expect(size.fontPx).toBe(9);
    expect(size.visible).toBeGreaterThan(200);
    expect(size.visible).toBeLessThan(900);
  });

  it("scales with the screen: a 4K stage at a 4K minimum holds the same names", () => {
    const hd = cloudSize({ width: 1920, height: 700, lengths: names(900), minPx: 9, maxPx: 36 });
    const uhd = cloudSize({ width: 3840, height: 1400, lengths: names(900), minPx: 18, maxPx: 72 });
    expect(uhd.visible).toBe(hd.visible);
    expect(uhd.fontPx).toBe(hd.fontPx * 2);
  });

  it("handles an empty cloud and an unmeasured area", () => {
    expect(cloudSize({ width: 1920, height: 700, lengths: [], minPx: 9, maxPx: 36 })).toEqual({ fontPx: 36, visible: 0 });
    expect(cloudSize({ width: 0, height: 0, lengths: names(3), minPx: 9, maxPx: 36 }).visible).toBe(3);
  });
});

describe("scatterRank", () => {
  it("is stable and spreads ids", () => {
    expect(scatterRank("abc")).toBe(scatterRank("abc"));
    expect(scatterRank("abc")).not.toBe(scatterRank("abd"));
  });
});
