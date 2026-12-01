import "@/lib/register-modules";
import type { Metadata } from "next";
import { BUS_TRANSPORT, busTransport } from "@tbook/modules";
import { eventRepository } from "@tbook/db";
import { resolveModules } from "@tbook/services";
import { Notice } from "@/components/notice";
import { PassengerList } from "@/components/bus/passenger-list";
import { ReturnTimePicker } from "@/components/bus/return-time-picker";
import { captainSetBoardingAction, captainSetReturnModeAction, captainSetReturnTimeAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Buszkapitány", robots: { index: false, follow: false } };

/**
 * Bus captain's page, opened from the link the organizer sends, or from a
 * signed 24-hour link on the guest's own page (`s.…`). No login: the
 * unguessable link is the access, and it shows this one bus only.
 * A demo link shows the same page, but nothing is saved.
 */
export default async function CaptainPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await busTransport.findRouteByCaptainPageToken(token);
  const route = found?.route ?? null;
  const demo = Boolean(found?.demo);
  const event = route ? await eventRepository.findById(String(route.eventId)) : null;
  const enabled = event ? (await resolveModules({ event })).isOn(BUS_TRANSPORT) : false;

  if (!route || !event || !enabled) {
    return (
      <main className="mx-auto grid min-h-svh max-w-md place-items-center p-4">
        <div className="bg-card grid gap-2 rounded-xl border p-6 text-center">
          <h1 className="text-lg font-semibold">A link nem érvényes</h1>
          <p className="text-muted-foreground text-sm">
            {token.startsWith("s.")
              ? "Ez a link 24 óráig érvényes. Lépj be újra a „Saját regisztrációm” oldalon, és nyisd meg onnan a buszkapitányi felületet, vagy használd az e-mailben kapott linket."
              : "Lehet, hogy a szervező új linket készített. Kérd el tőle a frisset."}
          </p>
        </div>
      </main>
    );
  }

  const passengers = await busTransport.listPassengers(route);
  const options = await busTransport.returnTimeOptionsForEvent(String(route.eventId));

  async function setBoarding(attendeeKey: string, leg: "outbound" | "return", status: "boarded" | "not_boarded" | null) {
    "use server";
    return captainSetBoardingAction(token, attendeeKey, leg, status);
  }

  async function setReturnMode(attendeeKey: string, mode: "bus" | "own" | null) {
    "use server";
    return captainSetReturnModeAction(token, attendeeKey, mode);
  }

  async function setReturnTime(time: string | null) {
    "use server";
    return captainSetReturnTimeAction(token, time);
  }

  return (
    <main className="mx-auto grid max-w-2xl gap-4 p-4 pb-16">
      <header className="grid gap-1">
        <p className="text-muted-foreground text-sm">{event.name}</p>
        <h1 className="text-2xl font-semibold">
          {route.code} · {route.city}
        </h1>
        <p className="text-muted-foreground text-sm">
          {route.stops?.length
            ? busTransport.routeStops(route).map((stop) => busTransport.stopShortLabel(stop)).join(" · ")
            : [route.pickupPoint, busTransport.formatDeparture(route.departureAt)].filter(Boolean).join(" · ")}
          {route.returnInfo && !route.returnTime ? ` · vissza: ${route.returnInfo}` : ""}
        </p>
      </header>
      {demo ? (
        <Notice tone="info" title="Bemutató">
          Így látja a buszkapitány a felületet. Itt bármit kipróbálhatsz: a jelölések nem mentődnek, és frissítéskor eltűnnek.
        </Notice>
      ) : null}
      <ReturnTimePicker options={options} value={route.returnTime ?? ""} onSet={setReturnTime} demo={demo} />
      <PassengerList
        lang="hu"
        refreshSeconds={20}
        passengers={passengers.map((p) => ({ attendeeKey: p.attendeeKey, name: p.name, registrationNumber: p.registrationNumber, phone: p.phone, stop: route.stops?.length ? p.stop : "", outbound: p.outbound, return: p.return, returnMode: p.returnMode }))}
        onSet={setBoarding}
        onSetReturnMode={setReturnMode}
        demo={demo}
      />
    </main>
  );
}
