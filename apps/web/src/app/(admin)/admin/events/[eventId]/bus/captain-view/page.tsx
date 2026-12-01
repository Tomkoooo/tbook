import Link from "next/link";
import { BUS_TRANSPORT, busTransport } from "@tbook/modules";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { PageTitle } from "@/components/page-title";
import { requireAdminPage } from "@/lib/admin-page";
import { eventPath, eventPathWith } from "@/lib/event-routes";
import { requireEvent, requireEventModule } from "@/lib/require-module";
import { setBoardingAdminAction, setReturnModeAdminAction, setReturnTimeAdminAction } from "@/app/(admin)/admin/bus-actions";
import { BusSwitcher } from "@/components/bus/bus-switcher";
import { PassengerList } from "@/components/bus/passenger-list";
import { ReturnTimePicker } from "@/components/bus/return-time-picker";

export const dynamic = "force-dynamic";

/**
 * The captains' view for organizers: the same Hungarian, phone-sized page a
 * captain sees on their link, for every active bus, with a bus switcher
 * (`?route=<id>`, default: the first bus). Changes are saved as the
 * organizer (bus:board), like on a bus's own page.
 */
export default async function CaptainViewPage({ params, searchParams }: { params: Promise<{ eventId: string }>; searchParams: Promise<{ route?: string }> }) {
  const { eventId } = await params;
  const { route: wanted } = await searchParams;
  const { organizationId } = await requireAdminPage("bus:board");
  const event = await requireEvent(organizationId, eventId);
  const off = await requireEventModule(organizationId, event, BUS_TRANSPORT, "Bus transfers");
  if (off) return off;

  const routes = (await busTransport.listRoutes(eventId)).filter((route) => route.active);
  const back = { href: eventPath(eventId, "bus"), label: "Buses" };
  if (routes.length === 0) {
    return (
      <>
        <PageTitle title="Captain view" back={back} />
        <EmptyState title="No active buses" hint="Add a bus on the Buses page." />
      </>
    );
  }
  const passengers = await Promise.all(routes.map((route) => busTransport.listPassengers(route)));
  const index = Math.max(0, routes.findIndex((route) => String(route._id) === wanted));
  const route = routes[index]!;
  const list = passengers[index] ?? [];
  const routeId = String(route._id);
  const options = await busTransport.returnTimeOptionsForEvent(eventId);

  async function setBoarding(attendeeKey: string, leg: "outbound" | "return", status: "boarded" | "not_boarded" | null) {
    "use server";
    return setBoardingAdminAction(routeId, attendeeKey, leg, status);
  }

  async function setReturnMode(attendeeKey: string, mode: "bus" | "own" | null) {
    "use server";
    return setReturnModeAdminAction(routeId, attendeeKey, mode);
  }

  async function setReturnTime(time: string | null) {
    "use server";
    return setReturnTimeAdminAction(routeId, time);
  }

  return (
    <>
      <PageTitle
        title="Captain view"
        description="What the bus captains see on their link, for every bus (in Hungarian, as they see it). Your ticks are saved under your name."
        back={back}
        actions={
          <Button asChild variant="outline">
            <Link href={eventPath(eventId, "bus", routeId)}>Bus details</Link>
          </Button>
        }
      />
      <BusSwitcher
        current={routeId}
        items={routes.map((r, i) => {
          const out = busTransport.legCounts(passengers[i] ?? [], "outbound");
          const ret = busTransport.legCounts(passengers[i] ?? [], "return");
          return {
            routeId: String(r._id),
            code: r.code,
            city: r.city,
            href: eventPathWith(eventId, "bus", { route: String(r._id) }, "captain-view"),
            returnTime: r.returnTime ?? "",
            outbound: { boarded: out.boarded, booked: out.booked },
            back: { boarded: ret.boarded, booked: ret.booked },
          };
        })}
      />
      <div className="mx-auto grid w-full max-w-2xl gap-4">
        <header className="grid gap-1">
          <h2 className="text-2xl font-semibold">
            {route.code} · {route.city}
          </h2>
          <p className="text-muted-foreground text-sm">
            {route.stops?.length
              ? busTransport.routeStops(route).map((stop) => busTransport.stopShortLabel(stop)).join(" · ")
              : [route.pickupPoint, busTransport.formatDeparture(route.departureAt)].filter(Boolean).join(" · ")}
            {route.captainName ? ` · kapitány: ${route.captainName} ${route.captainPhone}` : " · nincs még kapitány"}
          </p>
        </header>
        <ReturnTimePicker key={routeId} options={options} value={route.returnTime ?? ""} onSet={setReturnTime} allowClear />
        <PassengerList
          key={`list-${routeId}`}
          lang="hu"
          refreshSeconds={20}
          passengers={list.map((p) => ({ attendeeKey: p.attendeeKey, name: p.name, registrationNumber: p.registrationNumber, phone: p.phone, stop: route.stops?.length ? p.stop : "", outbound: p.outbound, return: p.return, returnMode: p.returnMode }))}
          onSet={setBoarding}
          onSetReturnMode={setReturnMode}
        />
      </div>
    </>
  );
}
