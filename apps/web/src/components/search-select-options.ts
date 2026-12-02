import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { matchesTerms, searchTerms } from "../lib/text-match";

/** The pure option helpers behind `SearchSelect` (`search-select.tsx`), kept JSX-free so they can be unit-tested. */

export type SearchSelectOption = {
  value: string;
  label: string;
  /** Group heading (from `<optgroup label>`). */
  group?: string;
  disabled?: boolean;
};

/**
 * Reads native `<option>` / `<optgroup>` children (arrays and fragments
 * included) into a flat option list, so a `<select>` becomes a
 * `<SearchSelect>` by renaming the tag.
 */
export function parseSelectChildren(children: ReactNode, group?: string): SearchSelectOption[] {
  const out: SearchSelectOption[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const element = child as ReactElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>;
    if (element.type === Fragment) {
      out.push(...parseSelectChildren(element.props.children, group));
    } else if (element.type === "optgroup") {
      out.push(...parseSelectChildren(element.props.children, element.props.label));
    } else if (element.type === "option") {
      const label = nodeToText(element.props.children) || element.props.label || "";
      out.push({
        value: element.props.value === undefined ? label : String(element.props.value),
        label,
        group,
        disabled: element.props.disabled,
      });
    }
  });
  return out;
}

function nodeToText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeToText).join("");
  if (isValidElement(node)) return nodeToText((node.props as { children?: ReactNode }).children);
  return "";
}

/** Options matching the typed text (accent-, case- and fragment-insensitive, any word order). */
export function filterSearchOptions(options: SearchSelectOption[], query: string): SearchSelectOption[] {
  const terms = searchTerms(query);
  if (terms.length === 0) return options;
  return options.filter((option) => matchesTerms(`${option.group ?? ""} ${option.label}`, terms));
}

/** Label of the option holding `value` (empty string when there is none). */
export function selectedLabel(options: SearchSelectOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? "";
}

/**
 * The value a native `<select>` would hold: `value` when an option has it,
 * otherwise the first enabled option (a native select never shows "nothing"
 * unless it has an empty option), otherwise `""`.
 */
export function effectiveValue(options: SearchSelectOption[], value: string): string {
  if (options.some((option) => option.value === value)) return value;
  return options.find((option) => !option.disabled)?.value ?? "";
}

/** Next enabled index in `dir` (wrapping); -1 when nothing can be picked. */
export function stepActive(options: SearchSelectOption[], from: number, dir: 1 | -1): number {
  const n = options.length;
  if (n === 0) return -1;
  let index = from;
  for (let k = 0; k < n; k++) {
    index = (index + dir + n) % n;
    if (!options[index]!.disabled) return index;
  }
  return -1;
}

/**
 * The sizing/flex part of a class list (`w-28`, `flex-1`, `sm:col-span-2` …):
 * the wrapper around the input has to take part in the parent's layout, not
 * just the input.
 */
export function layoutClasses(className?: string): string {
  return (className ?? "")
    .split(/\s+/)
    .filter((token) => /^(w-|min-w-|max-w-|flex-|grow|shrink|basis-|col-|row-|self-|order-)/.test(token.split(":").pop() ?? ""))
    .join(" ");
}
