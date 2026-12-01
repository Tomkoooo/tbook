import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface BusSwitcherItem {
  routeId: string;
  code: string;
  city: string;
  href: string;
  returnTime: string;
  outbound: { boarded: number; booked: number };
  back: { boarded: number; booked: number };
}

/**
 * One chip per bus for the organizer's captain view: code, return time
 * ("no time" until the captain picks one) and boarded / booked on each
 * leg. The current bus is highlighted.
 */
export function BusSwitcher({ items, current }: { items: BusSwitcherItem[]; current: string }) {
  return (
    <nav aria-label="Buses" className="flex flex-wrap gap-2">
      {items.map((item) => {
        const active = item.routeId === current;
        return (
          <Button key={item.routeId} asChild size="sm" variant={active ? "default" : "outline"} className="h-auto flex-col items-start gap-0.5 py-1.5">
            <Link href={item.href} aria-current={active ? "page" : undefined} prefetch={false} title={item.city}>
              <span className="flex items-center gap-1.5 font-semibold">
                {item.code}
                {item.returnTime ? (
                  <span className="tabular-nums font-normal">↩ {item.returnTime}</span>
                ) : (
                  <Badge variant="warning" className="px-1 py-0 text-xs">
                    no time
                  </Badge>
                )}
              </span>
              <span className="text-xs font-normal tabular-nums opacity-80">
                out {item.outbound.boarded}/{item.outbound.booked} · back {item.back.boarded}/{item.back.booked}
              </span>
            </Link>
          </Button>
        );
      })}
    </nav>
  );
}
