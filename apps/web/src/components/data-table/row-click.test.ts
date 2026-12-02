import { describe, expect, it } from "vitest";
import { isInteractiveTarget, isNewTabClick, isRowActivationKey } from "./row-click";

/**
 * Unit tests run without a DOM, so a tiny element stand-in implements
 * `closest()` for the simple selectors the helper uses (`tag`, `[attr]`,
 * `[attr="value"]`).
 */
type FakeElement = { tag: string; attrs: Record<string, string>; parent?: FakeElement; closest: (selector: string) => FakeElement | null };

function matches(element: FakeElement, selector: string): boolean {
  const attr = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
  if (attr) return attr[1]! in element.attrs && (attr[2] === undefined || element.attrs[attr[1]!] === attr[2]);
  return element.tag === selector;
}

function el(tag: string, attrs: Record<string, string> = {}, parent?: FakeElement): FakeElement {
  const element: FakeElement = {
    tag,
    attrs,
    parent,
    closest(selector) {
      const parts = selector.split(",");
      for (let node: FakeElement | undefined = element; node; node = node.parent) if (parts.some((part) => matches(node!, part))) return node;
      return null;
    },
  };
  return element;
}

describe("isInteractiveTarget", () => {
  const td = el("td");
  it("ignores clicks on controls and elements inside them", () => {
    expect(isInteractiveTarget(el("span", {}, el("a", { href: "/x" }, td)) as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget(el("b", {}, el("button", {}, td)) as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget(el("input", {}, td) as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget(el("i", {}, el("div", { "data-row-ignore": "" }, td)) as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget(el("span", {}, el("div", { role: "checkbox" }, td)) as unknown as EventTarget)).toBe(true);
    expect(isInteractiveTarget(el("input", { role: "combobox" }, td) as unknown as EventTarget)).toBe(true);
  });

  it("lets plain cell content open the row", () => {
    expect(isInteractiveTarget(el("span", {}, td) as unknown as EventTarget)).toBe(false);
    expect(isInteractiveTarget(el("div", { role: "presentation" }, td) as unknown as EventTarget)).toBe(false);
    expect(isInteractiveTarget(null)).toBe(false);
  });
});

describe("row keys and modifiers", () => {
  it("activates on Enter and Space only", () => {
    expect(isRowActivationKey("Enter")).toBe(true);
    expect(isRowActivationKey(" ")).toBe(true);
    expect(isRowActivationKey("a")).toBe(false);
    expect(isRowActivationKey("Tab")).toBe(false);
  });

  it("detects new-tab clicks", () => {
    expect(isNewTabClick({ ctrlKey: true, metaKey: false, button: 0 })).toBe(true);
    expect(isNewTabClick({ ctrlKey: false, metaKey: true, button: 0 })).toBe(true);
    expect(isNewTabClick({ ctrlKey: false, metaKey: false, button: 1 })).toBe(true);
    expect(isNewTabClick({ ctrlKey: false, metaKey: false, button: 0 })).toBe(false);
  });
});
