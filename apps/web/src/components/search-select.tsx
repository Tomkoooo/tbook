"use client";

import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { AnchoredDropdown } from "@/components/anchored-dropdown";
import { effectiveValue, filterSearchOptions, parseSelectChildren, selectedLabel, stepActive, layoutClasses, type SearchSelectOption } from "@/components/search-select-options";
import { cn } from "@/lib/utils";

export type { SearchSelectOption } from "@/components/search-select-options";

/**
 * SearchSelect / SearchMultiSelect — the console's choice lists (tCrm template
 * 1.2.0, docs/08-ui-komponensek.md §5; ported from recplus). Always searchable
 * (accent-, case- and word-order-insensitive), keyboard friendly, scrolls past
 * ~20rem, supports `<optgroup>` headings and an empty "nothing chosen" option.
 *
 * A raw `<select>` is not allowed in `apps/web/src`
 * (`scripts/verify-native-select.mjs`); `NativeSelect` in `form-bits.tsx` is an
 * alias of `SearchSelect`.
 */

const FIELD_CLASS =
  "border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 h-9 w-full min-w-0 rounded-md border px-3 text-base shadow-xs outline-none transition-[color,box-shadow] md:text-sm focus-visible:ring-[3px]";

/** The shape native `onChange` handlers read: `e.target.value`. */
export type SearchSelectChangeEvent = {
  target: { value: string; name: string };
  currentTarget: { value: string; name: string };
};

export type SearchSelectProps = {
  /** `<option>` / `<optgroup>` children, like a native select. */
  children?: ReactNode;
  /** Alternative to children. */
  options?: SearchSelectOption[];
  name?: string;
  id?: string;
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (event: SearchSelectChangeEvent) => void;
  onValueChange?: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  emptyMessage?: string;
  className?: string;
  form?: string;
  title?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
};

/**
 * Searchable replacement for a native `<select>`: the value stays one of the
 * options, but the user can type to filter. Drop-in: same `<option>` children,
 * `name` (renders a form-submitting input, so Server Action and GET forms need
 * no change), `value` / `defaultValue`, `required`, `disabled`, and an
 * `onChange` that receives `{ target: { value } }`. `<option value="">` is the
 * "nothing chosen" entry.
 */
export function SearchSelect({
  children,
  options: optionsProp,
  name,
  id,
  value,
  defaultValue = "",
  onChange,
  onValueChange,
  required,
  disabled = false,
  placeholder,
  emptyMessage = "No matches",
  className,
  form,
  title,
  ...aria
}: SearchSelectProps) {
  const listId = useId();
  const options = useMemo(() => optionsProp ?? parseSelectChildren(children), [optionsProp, children]);
  const controlled = value !== undefined;
  const [inner, setInner] = useState(String(defaultValue));
  const current = effectiveValue(options, controlled ? String(value) : inner);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLUListElement>(null);
  const hiddenRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => filterSearchOptions(options, query), [options, query]);
  const label = selectedLabel(options, current);

  // A native select returns to its default on <form reset>.
  useEffect(() => {
    const owner = hiddenRef.current?.form;
    if (!owner || controlled) return;
    const onReset = () => setInner(String(defaultValue));
    owner.addEventListener("reset", onReset);
    return () => owner.removeEventListener("reset", onReset);
  }, [controlled, defaultValue]);

  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const openList = () => {
    if (disabled || open) return;
    setOpen(true);
    setQuery("");
    setActive(options.findIndex((option) => option.value === current && !option.disabled));
  };

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const pick = (option: SearchSelectOption) => {
    if (option.disabled) return;
    if (!controlled) setInner(option.value);
    // Let the form see a change, like a native select's (forms track "unsaved changes" with `<form onChange>`).
    const hidden = hiddenRef.current;
    if (hidden && hidden.value !== option.value) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(hidden, option.value);
      hidden.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const fieldName = name ?? "";
    onChange?.({ target: { value: option.value, name: fieldName }, currentTarget: { value: option.value, name: fieldName } });
    onValueChange?.(option.value);
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return openList();
      setActive((index) => stepActive(filtered, index, event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter") {
      if (!open) return;
      event.preventDefault(); // never submits the surrounding form while the list is open
      const option = filtered[active] ?? (filtered.length === 1 ? filtered[0] : undefined);
      if (option) pick(option);
    } else if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        event.stopPropagation(); // don't close a surrounding dialog as well
        close();
      }
    } else if (event.key === "Tab") {
      close();
    }
  };

  // Group headings: print one when the group changes.
  let lastGroup: string | undefined;

  return (
    <AnchoredDropdown
      open={open && !disabled}
      onClose={close}
      id={listId}
      anchorClassName={layoutClasses(className)}
      anchor={
        <>
          <input
            id={id}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-label={aria["aria-label"]}
            aria-labelledby={aria["aria-labelledby"]}
            aria-describedby={aria["aria-describedby"]}
            aria-invalid={aria["aria-invalid"]}
            title={title}
            autoComplete="off"
            disabled={disabled}
            value={open ? query : label}
            placeholder={open ? label || placeholder : placeholder}
            onChange={(event) => {
              // Typing a search is not a change of the field: keep it from a surrounding `<form onChange>`.
              event.stopPropagation();
              setQuery(event.target.value);
              setOpen(true);
              setActive(filterSearchOptions(options, event.target.value).findIndex((option) => !option.disabled));
            }}
            onFocus={openList}
            onClick={openList}
            onBlur={close}
            onKeyDown={onKeyDown}
            className={cn(FIELD_CLASS, "cursor-pointer truncate pr-8 disabled:cursor-not-allowed disabled:opacity-50", className)}
          />
          <ChevronDown aria-hidden className="text-muted-foreground pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2" />
          {name || required ? (
            <input
              ref={hiddenRef}
              type="text"
              name={name}
              form={form}
              value={current}
              required={required}
              disabled={disabled}
              // Not readOnly: readonly inputs skip `required` validation. Changes come only from pick().
              onChange={() => undefined}
              tabIndex={-1}
              aria-hidden
              className="pointer-events-none absolute bottom-0 left-0 h-px w-full opacity-0"
            />
          ) : null}
        </>
      }
    >
      {/* Keep focus in the input while clicking items or dragging the scrollbar. */}
      <ul ref={listRef} onMouseDown={(event) => event.preventDefault()}>
        {filtered.length === 0 ? <li className="text-muted-foreground px-3 py-2 text-sm">{emptyMessage}</li> : null}
        {filtered.map((option, index) => {
          const heading = option.group !== lastGroup ? option.group : undefined;
          lastGroup = option.group;
          return (
            <Fragment key={`${option.group ?? ""}|${option.value}|${index}`}>
              {heading ? (
                <li role="presentation" className="text-muted-foreground px-3 pt-2 pb-1 text-xs font-medium">
                  {heading}
                </li>
              ) : null}
              <li role="presentation">
                <button
                  type="button"
                  role="option"
                  data-idx={index}
                  tabIndex={-1}
                  disabled={option.disabled}
                  aria-selected={option.value === current}
                  className={cn(
                    "hover:bg-accent flex w-full items-center gap-2 px-3 py-2 text-left text-sm disabled:opacity-50",
                    index === active && "bg-accent",
                    option.value === "" && "text-muted-foreground",
                  )}
                  onClick={() => pick(option)}
                >
                  <span className="flex-1 break-words">{option.label || "—"}</span>
                  {option.value === current ? <Check className="size-4 shrink-0" /> : null}
                </button>
              </li>
            </Fragment>
          );
        })}
      </ul>
    </AnchoredDropdown>
  );
}

export type SearchMultiSelectProps = {
  options: SearchSelectOption[];
  /** Each chosen value is submitted as its own `name` field (like `<select multiple>`). */
  name?: string;
  id?: string;
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
  disabled?: boolean;
  placeholder?: string;
  emptyMessage?: string;
  className?: string;
  "aria-label"?: string;
};

/** Searchable multi-pick: chosen items show as removable chips, the list stays open while picking. */
export function SearchMultiSelect({
  options,
  name,
  id,
  value,
  defaultValue = [],
  onValueChange,
  disabled = false,
  placeholder = "Search…",
  emptyMessage = "No matches",
  className,
  ...aria
}: SearchMultiSelectProps) {
  const listId = useId();
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue);
  const current = controlled ? value : inner;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const filtered = useMemo(() => filterSearchOptions(options, query), [options, query]);

  const set = (next: string[]) => {
    if (!controlled) setInner(next);
    onValueChange?.(next);
  };
  const toggle = (item: string) => set(current.includes(item) ? current.filter((x) => x !== item) : [...current, item]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return setOpen(true);
      setActive((index) => stepActive(filtered, index, event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      const option = filtered[active];
      if (option && !option.disabled) toggle(option.value);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "Backspace" && query === "" && current.length > 0) {
      set(current.slice(0, -1));
    }
  };

  return (
    <AnchoredDropdown
      open={open && !disabled}
      onClose={() => setOpen(false)}
      id={listId}
      anchor={
        <div className={cn("border-input bg-background flex min-h-9 w-full flex-wrap items-center gap-1 rounded-md border px-2 py-1 text-sm shadow-xs", disabled && "opacity-50", className)}>
          {current.map((item) => (
            <span key={item} className="bg-secondary text-secondary-foreground inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs">
              {selectedLabel(options, item) || item}
              {!disabled ? (
                <button type="button" aria-label={`Remove ${selectedLabel(options, item) || item}`} onClick={() => toggle(item)} className="hover:opacity-70">
                  <X className="size-3" />
                </button>
              ) : null}
            </span>
          ))}
          <input
            id={id}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-label={aria["aria-label"]}
            autoComplete="off"
            disabled={disabled}
            value={query}
            placeholder={current.length === 0 ? placeholder : undefined}
            onChange={(event) => {
              event.stopPropagation();
              setQuery(event.target.value);
              setOpen(true);
              setActive(0);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              setQuery("");
            }}
            onKeyDown={onKeyDown}
            className="min-w-24 flex-1 bg-transparent text-base outline-none md:text-sm"
          />
          {name ? current.map((item) => <input key={item} type="hidden" name={name} value={item} />) : null}
        </div>
      }
    >
      <ul onMouseDown={(event) => event.preventDefault()}>
        {filtered.length === 0 ? <li className="text-muted-foreground px-3 py-2 text-sm">{emptyMessage}</li> : null}
        {filtered.map((option, index) => (
          <li key={option.value} role="presentation">
            <button
              type="button"
              role="option"
              tabIndex={-1}
              disabled={option.disabled}
              aria-selected={current.includes(option.value)}
              onClick={() => toggle(option.value)}
              className={cn("hover:bg-accent flex w-full items-center gap-2 px-3 py-2 text-left text-sm disabled:opacity-50", index === active && "bg-accent")}
            >
              <span className="flex-1 break-words">{option.label}</span>
              {current.includes(option.value) ? <Check className="size-4 shrink-0" /> : null}
            </button>
          </li>
        ))}
      </ul>
    </AnchoredDropdown>
  );
}
