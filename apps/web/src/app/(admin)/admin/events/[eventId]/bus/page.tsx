import Link from "next/link";
import { Download, Eye } from "lucide-react";
import { BUS_TRANSPORT, busTransport } from "@tbook/modules";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/empty-state";
import { PageTitle } from "@/components/page-title";
import { SectionCard } from "@/components/section-card";
import { requireAdminPage } from "@/lib/admin-page";
import { hasPermissionOrFallback } from "@/lib/permission-fallbacks";
import { eventPath, eventPathWith } from "@/lib/event-routes";
import { requireEvent, requireEventModule } from "@/lib/require-module";
import { BusRouteDialog, BusRouteRowActions, RecountSeatsButton, RouteRequestButton, SendAllCaptainLinksButton } from "./bus-controls";
import { BusWaitlistTable } from "./bus-waitlist-table";

export const dynamic = "force-dynamic";

function toDateTimeLocal(date: Date | null): string {
  if (!date) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export default async function BusPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  // Captains (bus:board) see the list and open a bus to mark boarding; only bus:manage edits.
  const { organizationId, permissions } = await requireAdminPage("bus:board");
  const canManage = hasPermissionOrFallback(permissions, "bus:manage");
  const event = await requireEvent(organizationId, eventId);
  const off = await requireEventModule(organizationId, event, BUS_TRANSPORT, "Bus transfers");
  if (off) return off;

  const routes = await busTransport.listRoutes(eventId);
  const passengers = await Promise.all(routes.map((route) => busTransport.listPassengers(route)));
  // Per bus: live passengers who haven't had its current captain's details (null = no captain name/phone yet).
  const captainPending = canManage
    ? await Promise.all(routes.map(async (route) => (busTransport.hasCaptain(route) ? (await busTransport.captainNoticeRecipients(route)).length : null)))
    : routes.map(() => null);
  const waitlist = await busTransport.listBusWaitlist(eventId);
  const routeRequestCount = canManage ? await busTransport.countBusRouteRequests(eventId) : 0;
  const totals = routes.reduce((sum, route) => ({ seats: sum.seats + route.capacity, taken: sum.taken + route.seatsTaken }), { seats: 0, taken: 0 });

  return (
    <>
      <PageTitle
        title="Buses"
        back={{ href: eventPath(eventId), label: event.name }}
        description="Routes guests choose at registration, their seats, captains and boarding."
        actions={
          <>
            {routes.some((route) => route.active) ? (
              <Button asChild variant="outline">
                <Link href={eventPath(eventId, "bus", "captain-view")}>
                  <Eye /> Captain view (all buses)
                </Link>
              </Button>
            ) : null}
            {canManage ? (
              <>
                <Button asChild variant="outline">
                  <Link href={eventPath(eventId, "bus", "export")} prefetch={false}>
                    <Download /> Export (xlsx)
                  </Link>
                </Button>
                <BusRouteDialog eventId={eventId} route={null} />
              </>
            ) : null}
          </>
        }
      />
      <SectionCard
        title={`${event.name} — ${routes.length} buses`}
        description={`${totals.taken} of ${totals.seats} seats taken · ${waitlist.length} on the bus waitlist. Bulk-add buses from a spreadsheet on the Data page.`}
        actions={
          canManage ? (
            <div className="flex flex-wrap items-start justify-end gap-2">
              <SendAllCaptainLinksButton eventId={eventId} count={routes.filter((route) => route.active && route.captainEmail?.trim()).length} />
              <RecountSeatsButton eventId={eventId} />
            </div>
          ) : undefined
        }
        flush
      >
        {routes.length === 0 ? (
          <EmptyState title="No buses yet" hint="Add one, or import the route list (Data → Import → Bus routes)." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bus</TableHead>
                <TableHead>Pickup</TableHead>
                <TableHead className="text-right">Seats</TableHead>
                <TableHead>Captain</TableHead>
                <TableHead>Return</TableHead>
                <TableHead className="text-right">Outbound</TableHead>
                <TableHead className="text-right">Return</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {routes.map((route, index) => {
                const list = passengers[index] ?? [];
                const out = busTransport.legCounts(list, "outbound");
                const back = busTransport.legCounts(list, "return");
                const routeId = String(route._id);
                return (
                  <TableRow key={routeId}>
                    <TableCell>
                      <Link href={eventPath(eventId, "bus", routeId)} className="font-medium hover:underline">
                        {route.code} · {route.city}
                      </Link>
                      {!route.active ? (
                        <Badge variant="warning" className="ml-2">
                          hidden
                        </Badge>
                      ) : (
                        <div>
                          <Link href={eventPathWith(eventId, "bus", { route: routeId }, "captain-view")} className="text-muted-foreground text-xs hover:underline">
                            captain view
                          </Link>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {route.stops?.length ? (
                        <ul className="grid gap-0.5">
                          {busTransport.routeStops(route).map((stop, stopIndex) => (
                            <li key={stopIndex} className="text-sm">
                              {busTransport.stopShortLabel(stop)}
                              <span className="text-muted-foreground text-xs"> · {list.filter((p) => p.stopIndex === stopIndex).length} booked</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <>
                          {route.pickupPoint || "—"}
                          <div className="text-muted-foreground text-xs">{busTransport.formatDeparture(route.departureAt)}</div>
                        </>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {route.seatsTaken} / {route.capacity}
                    </TableCell>
                    <TableCell>
                      {route.captainName || "—"}
                      <div className="text-muted-foreground text-xs">
                        {route.captainPhone}
                        {route.captainTokenHash ? ` · link …${route.captainTokenHint}` : " · no link"}
                      </div>
                      {route.captainEmail ? <div className="text-muted-foreground text-xs">{route.captainEmail}</div> : null}
                      {route.captainDemoTokenHash ? <div className="text-muted-foreground text-xs">demo link …{route.captainDemoTokenHint}</div> : null}
                      {captainPending[index] ? <div className="text-xs text-warning">{captainPending[index]} not told yet</div> : null}
                    </TableCell>
                    <TableCell>
                      {route.returnTime ? (
                        <span className="font-medium tabular-nums">{route.returnTime}</span>
                      ) : (
                        <Badge variant="warning">not chosen</Badge>
                      )}
                      {list.some((p) => p.returnMode === "own") ? (
                        <div className="text-muted-foreground text-xs">{list.filter((p) => p.returnMode === "own").length} on their own</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {out.boarded}/{out.booked}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {back.boarded}/{back.booked}
                    </TableCell>
                    <TableCell className="text-right">
                      {canManage ? (
                        <BusRouteRowActions
                          eventId={eventId}
                          hasLink={Boolean(route.captainTokenHash)}
                          returnTime={route.returnTime ?? ""}
                          captainNoticePending={captainPending[index] ?? null}
                          route={{
                            id: routeId,
                            code: route.code,
                            city: route.city,
                            pickupPoint: route.pickupPoint,
                            departureAt: toDateTimeLocal(route.departureAt),
                            returnInfo: route.returnInfo,
                            capacity: route.capacity,
                            captainName: route.captainName,
                            captainPhone: route.captainPhone,
                            captainEmail: route.captainEmail ?? "",
                            notes: route.notes,
                            active: route.active,
                            sortOrder: route.sortOrder,
                            stops: busTransport.routeStops(route).map((stop) => ({ city: stop.city, pickupPoint: stop.pickupPoint, departureAt: toDateTimeLocal(stop.departureAt) })),
                          }}
                        />
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </SectionCard>
      <SectionCard
        title={`Bus waitlist — ${waitlist.length}`}
        actions={canManage ? <RouteRequestButton eventId={eventId} count={routeRequestCount} /> : undefined}
        description="Guests who chose “notify me” (for a route) because their bus was full. They hold no seat and aren't on any passenger list. When seats free up they get an email (at most once per new free seats, or every 6 hours) and pick a bus on the site."
        flush
      >
        <BusWaitlistTable eventId={eventId} waitlist={waitlist} showNotified />
      </SectionCard>
    </>
  );
}
