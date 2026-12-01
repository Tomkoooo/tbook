"use client";

import { useEffect, useMemo, useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bus, Check, Footprints, Phone, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Notice } from "@/components/notice";

export interface PassengerRow {
  attendeeKey: string;
  name: string;
  registrationNumber: string | null;
  phone: string;
  /** Where they board on a multi-stop bus, e.g. "15:00 Győr – Szent István út" (empty for a single-stop bus). */
  stop?: string;
  outbound: "boarded" | "not_boarded" | null;
  return: "boarded" | "not_boarded" | null;
  /** Going home on the bus or on their own (only used when the list gets `onSetReturnMode`). */
  returnMode?: ReturnMode | null;
}

type ReturnMode = "bus" | "own";
type Leg = "outbound" | "return";
type Status = "boarded" | "not_boarded";

const TEXT = {
  en: {
    outbound: "Outbound",
    return: "Return",
    booked: "Booked",
    boarded: "Boarded",
    notBoarded: "Not boarded",
    missing: "Not marked",
    search: "Search by name or registration number",
    none: "No passenger matches.",
    empty: "Nobody is booked on this bus yet.",
    markBoarded: "Boarded",
    markNotBoarded: "Not boarded",
    returnLabel: "Return:",
    returnBus: "By bus",
    returnOwn: "On own",
    ownBadge: "Goes home on their own",
  },
  hu: {
    outbound: "Odaút",
    return: "Visszaút",
    booked: "Foglalt",
    boarded: "Felszállt",
    notBoarded: "Nem szállt fel",
    missing: "Jelöletlen",
    search: "Keresés névre vagy azonosítóra",
    none: "Nincs találat.",
    empty: "Erre a buszra még senki nem foglalt.",
    markBoarded: "Felszállt",
    markNotBoarded: "Nem szállt fel",
    returnLabel: "Vissza:",
    returnBus: "Busszal",
    returnOwn: "Egyénileg",
    ownBadge: "Egyénileg megy haza",
  },
} as const;

/**
 * A bus's passengers with a boarding status per leg. One tap marks a
 * passenger; tapping the active status again clears it. Shared by the
 * admin page and the captain's link page (each passes its own save action).
 * With `onSetReturnMode` each row also gets "Vissza: busszal / egyénileg";
 * passengers going home on their own don't count on the return leg.
 * `demo`: nothing is saved, the marks live in this browser tab only.
 */
export function PassengerList({
  passengers,
  onSet,
  lang = "en",
  refreshSeconds,
  onSetReturnMode,
  demo = false,
}: {
  passengers: PassengerRow[];
  onSet: (attendeeKey: string, leg: Leg, status: Status | null) => Promise<{ ok: boolean; message?: string }>;
  onSetReturnMode?: (attendeeKey: string, mode: ReturnMode | null) => Promise<{ ok: boolean; message?: string }>;
  demo?: boolean;
  lang?: keyof typeof TEXT;
  /** Re-read the list periodically, so parallel markings show up. */
  refreshSeconds?: number;
}) {
  const t = TEXT[lang];
  const router = useRouter();
  const [leg, setLeg] = useState<Leg>("outbound");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  type Change = { attendeeKey: string; patch: Partial<Pick<PassengerRow, Leg | "returnMode">> };
  const applyChange = (current: PassengerRow[], change: Change) => current.map((row) => (row.attendeeKey === change.attendeeKey ? { ...row, ...change.patch } : row));
  const [optimisticRows, applyOptimistic] = useOptimistic(passengers, applyChange);
  // Demo: marks are kept here only (no server, no refresh).
  const [demoRows, setDemoRows] = useState(passengers);
  const rows = demo ? demoRows : optimisticRows;

  useEffect(() => {
    if (!refreshSeconds || demo) return;
    const timer = setInterval(() => router.refresh(), refreshSeconds * 1000);
    return () => clearInterval(timer);
  }, [refreshSeconds, router, demo]);

  const counts = useMemo(() => {
    // On the return leg, who goes home on their own isn't expected on the bus.
    const expected = leg === "return" ? rows.filter((row) => row.returnMode !== "own") : rows;
    const boarded = expected.filter((row) => row[leg] === "boarded").length;
    const notBoarded = expected.filter((row) => row[leg] === "not_boarded").length;
    return { booked: expected.length, boarded, notBoarded, missing: expected.length - boarded - notBoarded };
  }, [rows, leg]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/[\s-]+/g, "");
    if (!q) return rows;
    return rows.filter((row) => row.name.toLowerCase().replace(/\s+/g, "").includes(q) || (row.registrationNumber ?? "").toLowerCase().replace(/-/g, "").includes(q));
  }, [rows, query]);

  const save = (change: Change, send: () => Promise<{ ok: boolean; message?: string }>) => {
    if (demo) {
      setDemoRows((current) => applyChange(current, change));
      return;
    }
    startTransition(async () => {
      applyOptimistic(change);
      const result = await send();
      setError(result.ok ? null : (result.message ?? "Error"));
      router.refresh();
    });
  };

  const mark = (row: PassengerRow, status: Status) => {
    const next = row[leg] === status ? null : status;
    save({ attendeeKey: row.attendeeKey, patch: { [leg]: next } }, () => onSet(row.attendeeKey, leg, next));
  };

  const markReturn = (row: PassengerRow, mode: ReturnMode) => {
    if (!onSetReturnMode) return;
    const next = row.returnMode === mode ? null : mode;
    save({ attendeeKey: row.attendeeKey, patch: { returnMode: next } }, () => onSetReturnMode(row.attendeeKey, next));
  };

  return (
    <div className="grid gap-4">
      <Tabs value={leg} onValueChange={(value) => setLeg(value as Leg)}>
        <TabsList className="w-full">
          <TabsTrigger value="outbound">{t.outbound}</TabsTrigger>
          <TabsTrigger value="return">{t.return}</TabsTrigger>
        </TabsList>
      </Tabs>
      <dl className="grid grid-cols-4 gap-2 text-center">
        {[
          [t.booked, counts.booked],
          [t.boarded, counts.boarded],
          [t.notBoarded, counts.notBoarded],
          [t.missing, counts.missing],
        ].map(([label, value]) => (
          <div key={label} className="bg-muted rounded-lg p-2">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="relative">
        <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.search} className="pl-9" aria-label={t.search} />
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {rows.length === 0 ? (
        <p className="text-muted-foreground py-6 text-center text-sm">{t.empty}</p>
      ) : visible.length === 0 ? (
        <p className="text-muted-foreground py-6 text-center text-sm">{t.none}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {visible.map((row) => {
            const status = row[leg];
            return (
              <li key={row.attendeeKey} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {row.name}
                    {leg === "return" && row.returnMode === "own" ? (
                      <Badge variant="info" className="ml-2 align-middle">
                        {t.ownBadge}
                      </Badge>
                    ) : null}
                  </p>
                  <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs">
                    {row.stop ? <span>{row.stop}</span> : null}
                    {row.registrationNumber ? <span className="font-mono">{row.registrationNumber}</span> : null}
                    {row.phone ? (
                      <a href={`tel:${row.phone.replace(/\s+/g, "")}`} className="inline-flex items-center gap-1 hover:underline">
                        <Phone className="size-3" /> {row.phone}
                      </a>
                    ) : null}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={status === "boarded" ? "default" : "outline"}
                    aria-pressed={status === "boarded"}
                    onClick={() => mark(row, "boarded")}
                  >
                    <Check /> {t.markBoarded}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={status === "not_boarded" ? "destructive" : "outline"}
                    aria-pressed={status === "not_boarded"}
                    onClick={() => mark(row, "not_boarded")}
                  >
                    <X /> {t.markNotBoarded}
                  </Button>
                </div>
                {onSetReturnMode ? (
                  <div className="flex w-full items-center justify-end gap-2">
                    <span className="text-muted-foreground text-xs">{t.returnLabel}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant={row.returnMode === "bus" ? "default" : "outline"}
                      aria-pressed={row.returnMode === "bus"}
                      onClick={() => markReturn(row, "bus")}
                    >
                      <Bus /> {t.returnBus}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={row.returnMode === "own" ? "default" : "outline"}
                      aria-pressed={row.returnMode === "own"}
                      onClick={() => markReturn(row, "own")}
                    >
                      <Footprints /> {t.returnOwn}
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
