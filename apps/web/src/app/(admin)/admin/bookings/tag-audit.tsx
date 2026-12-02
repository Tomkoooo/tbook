import Link from "next/link";
import type { GuestTagAudit } from "@tbook/services";
import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/**
 * Why the guests in the list carry a tag: which row of the event's imported
 * tag list (keyed by the identifying answer, e.g. employee ID) tagged whom,
 * who got the tag another way (by hand), and which rows are still waiting for
 * a guest — not registered yet, or registered under a different ID. Shown on
 * the guest list when it is filtered to one tag of one event.
 */
export function GuestTagAuditPanel({ audit }: { audit: GuestTagAudit }) {
  const byRule = audit.tagged.filter((guest) => guest.ruleValue);
  const otherwise = audit.tagged.filter((guest) => !guest.ruleValue);
  const idLabel = audit.identifierLabel ?? "ID";
  return (
    <details className="group">
      <summary className="text-muted-foreground hover:text-foreground flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
        Why tagged “{audit.tag}” · {audit.tagged.length} guests · tag list: {audit.ruleCount} rows, {audit.waiting.length} waiting
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <section className="bg-card rounded-xl border p-3 shadow-xs">
          <h3 className="mb-1 text-sm font-medium">From the tag list · {byRule.length}</h3>
          <p className="text-muted-foreground mb-2 text-xs">The guest&apos;s {idLabel} is a row of the imported list.</p>
          <ul className="grid max-h-64 gap-1 overflow-y-auto text-sm">
            {byRule.map((guest) => (
              <li key={guest.voucherId} className="flex items-baseline justify-between gap-2">
                <Link className="truncate hover:underline" href={`/admin/bookings/${guest.bookingId}`}>
                  {guest.name}
                  {guest.position > 1 ? <span className="text-muted-foreground"> · guest {guest.position}</span> : null}
                </Link>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{guest.ruleValue}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="bg-card rounded-xl border p-3 shadow-xs">
          <h3 className="mb-1 text-sm font-medium">Tagged another way · {otherwise.length}</h3>
          <p className="text-muted-foreground mb-2 text-xs">By hand on the booking, or the list row had a different {idLabel}.</p>
          {otherwise.length === 0 ? (
            <p className="text-muted-foreground text-sm">None.</p>
          ) : (
            <ul className="grid max-h-64 gap-1 overflow-y-auto text-sm">
              {otherwise.map((guest) => (
                <li key={guest.voucherId} className="flex items-baseline justify-between gap-2">
                  <Link className="truncate hover:underline" href={`/admin/bookings/${guest.bookingId}`}>
                    {guest.name}
                  </Link>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{guest.identifier || "–"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="bg-card rounded-xl border p-3 shadow-xs">
          <h3 className="mb-1 text-sm font-medium">Waiting for a guest · {audit.waiting.length}</h3>
          <p className="text-muted-foreground mb-2 text-xs">
            No registered guest answered these {idLabel} values: not registered yet, or registered with a different {idLabel}. They are tagged automatically when someone registers with it.
          </p>
          {audit.waiting.length === 0 ? (
            <p className="text-muted-foreground text-sm">None.</p>
          ) : (
            <div className="flex flex-wrap gap-1">
              {audit.waiting.map((value) => (
                <Badge key={value} variant="neutral" className="tabular-nums">
                  {value}
                </Badge>
              ))}
            </div>
          )}
        </section>
      </div>
    </details>
  );
}
