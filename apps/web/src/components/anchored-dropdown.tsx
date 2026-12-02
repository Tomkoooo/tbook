"use client";

import { useCallback, useRef, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";

export type AnchoredDropdownProps = {
  open: boolean;
  onClose: () => void;
  /** The input (and anything around it) the list hangs from — clicks here never close it. */
  anchor: ReactNode;
  anchorClassName?: string;
  children: ReactNode;
  id?: string;
  role?: string;
  className?: string;
};

const SCROLL_EVENTS = ["wheel", "touchmove"] as const;
const stopToDocument = (event: Event) => event.stopPropagation();

/**
 * Result list for a type-ahead input (tCrm template, from recplus), rendered in
 * a portal so a card's `overflow-hidden` or a scroll container can't clip it.
 * Built on Radix Popover so it stacks and stays clickable inside Dialogs and
 * Sheets, flips above the input near the bottom of the screen and never grows
 * past the visible space. Focus stays in the input.
 *
 * Inside a modal, Radix locks scrolling with listeners on `document` that
 * cancel wheel/touch events starting outside the dialog — and this list is
 * portalled to `<body>`. So the list stops those events from reaching
 * `document`, and the browser scrolls it natively.
 */
export function AnchoredDropdown({ open, onClose, anchor, anchorClassName, children, id, role = "listbox", className }: AnchoredDropdownProps) {
  const anchorRef = useRef<HTMLDivElement>(null);
  // Callback ref: the content mounts and unmounts with `open`.
  const contentRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    for (const type of SCROLL_EVENTS) node.addEventListener(type, stopToDocument, { passive: true });
    return () => {
      for (const type of SCROLL_EVENTS) node.removeEventListener(type, stopToDocument);
    };
  }, []);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <PopoverPrimitive.Anchor asChild>
        <div ref={anchorRef} className={cn("relative w-full", anchorClassName)}>
          {anchor}
        </div>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          ref={contentRef}
          id={id}
          role={role}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (anchorRef.current?.contains(event.target as Node)) event.preventDefault();
          }}
          className={cn(
            "bg-popover text-popover-foreground z-50 w-[var(--radix-popover-trigger-width)] overflow-auto overscroll-contain rounded-md border shadow-md",
            "max-h-[min(20rem,var(--radix-popover-content-available-height))]",
            className,
          )}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
