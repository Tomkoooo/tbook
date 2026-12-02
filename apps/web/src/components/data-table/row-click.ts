/**
 * Opening a table row by clicking or pressing a key on the row itself, without
 * hijacking clicks on the controls inside it (tCrm template 1.2.0,
 * docs/07-datatable.md §6; ported from recplus).
 */

const INTERACTIVE_SELECTOR = [
  "a",
  "button",
  "input",
  "select",
  "textarea",
  "label",
  "summary",
  '[role="button"]',
  '[role="checkbox"]',
  '[role="combobox"]',
  '[role="menuitem"]',
  '[role="switch"]',
  '[role="link"]',
  '[contenteditable="true"]',
  "[data-row-ignore]",
].join(",");

/** True when `target` is (inside) a control that handles its own click. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  return (target as Element).closest(INTERACTIVE_SELECTOR) !== null;
}

/** Enter and Space activate a focused row, like a button. */
export function isRowActivationKey(key: string): boolean {
  return key === "Enter" || key === " " || key === "Spacebar";
}

/** Ctrl/Cmd/middle click means "open in a new tab" for a row that links to a page. */
export function isNewTabClick(event: { ctrlKey: boolean; metaKey: boolean; button: number }): boolean {
  return event.ctrlKey || event.metaKey || event.button === 1;
}

/** True while the user is selecting text inside the row — that must not open it. */
export function hasTextSelection(): boolean {
  if (typeof window === "undefined" || typeof window.getSelection !== "function") return false;
  const selection = window.getSelection();
  return Boolean(selection) && !selection!.isCollapsed && selection!.toString().length > 0;
}
