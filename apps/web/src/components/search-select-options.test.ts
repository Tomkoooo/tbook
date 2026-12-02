import { createElement, Fragment } from "react";
import { describe, expect, it } from "vitest";
import { effectiveValue, filterSearchOptions, layoutClasses, parseSelectChildren, selectedLabel, stepActive, type SearchSelectOption } from "./search-select-options";

const options: SearchSelectOption[] = [
  { value: "", label: "Not yet" },
  { value: "a", label: "Kovács Árpád" },
  { value: "b", label: "Nagy Béla", disabled: true },
  { value: "c", label: "Szabó Éva" },
];

describe("parseSelectChildren", () => {
  it("reads options, arrays, fragments and optgroups", () => {
    const tree = [
      createElement("option", { key: "e", value: "" }, "Choose"),
      [1, 2].map((n) => createElement("option", { key: n, value: n }, `Name ${n}`)),
      createElement(Fragment, { key: "f" }, createElement("option", { value: "f" }, "F")),
      createElement("optgroup", { key: "g", label: "Group" }, [createElement("option", { key: "x", value: "x" }, "X")]),
    ];
    expect(parseSelectChildren(tree)).toEqual([
      { value: "", label: "Choose", group: undefined, disabled: undefined },
      { value: "1", label: "Name 1", group: undefined, disabled: undefined },
      { value: "2", label: "Name 2", group: undefined, disabled: undefined },
      { value: "f", label: "F", group: undefined, disabled: undefined },
      { value: "x", label: "X", group: "Group", disabled: undefined },
    ]);
  });

  it("uses the text as value when an option has none, and skips null children", () => {
    const parsed = parseSelectChildren([null, createElement("option", { key: "t" }, "Text")]);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.value).toBe("Text");
  });
});

describe("filterSearchOptions", () => {
  it("returns everything for an empty query", () => {
    expect(filterSearchOptions(options, "  ")).toHaveLength(4);
  });
  it("ignores accents, case and word order", () => {
    expect(filterSearchOptions(options, "arpad kov").map((option) => option.value)).toEqual(["a"]);
    expect(filterSearchOptions(options, "EVA").map((option) => option.value)).toEqual(["c"]);
  });
  it("matches the group heading too", () => {
    expect(filterSearchOptions([{ value: "1", label: "One", group: "Hotels" }], "hot")).toHaveLength(1);
  });
  it("finds nothing for an unknown fragment", () => {
    expect(filterSearchOptions(options, "zzz")).toEqual([]);
  });
});

describe("selectedLabel / effectiveValue", () => {
  it("returns the label of the value, empty when unknown", () => {
    expect(selectedLabel(options, "c")).toBe("Szabó Éva");
    expect(selectedLabel(options, "none")).toBe("");
  });

  it("falls back to the first enabled option like a native select", () => {
    expect(effectiveValue(options, "c")).toBe("c");
    expect(effectiveValue(options, "missing")).toBe("");
    expect(effectiveValue(options.slice(1), "")).toBe("a");
    expect(effectiveValue([{ value: "x", label: "X", disabled: true }, { value: "y", label: "Y" }], "")).toBe("y");
    expect(effectiveValue([], "")).toBe("");
  });
});

describe("stepActive", () => {
  it("skips disabled options and wraps", () => {
    expect(stepActive(options, 1, 1)).toBe(3);
    expect(stepActive(options, 3, 1)).toBe(0);
    expect(stepActive(options, 0, -1)).toBe(3);
  });
  it("returns -1 for an empty list", () => {
    expect(stepActive([], -1, 1)).toBe(-1);
  });
});

describe("layoutClasses", () => {
  it("keeps only the sizing and flex classes", () => {
    expect(layoutClasses("border-input h-9 w-28 flex-1 sm:col-span-2 px-3")).toBe("w-28 flex-1 sm:col-span-2");
    expect(layoutClasses(undefined)).toBe("");
  });
});
