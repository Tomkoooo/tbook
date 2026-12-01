"use server";

import "@/lib/register-modules";
import { revalidatePath } from "next/cache";
import { ActionError } from "@tbook/actions";
import { BUS_TRANSPORT, busTransport } from "@tbook/modules";
import { resolveModules } from "@tbook/services";

/**
 * The captain's writes, all on their own bus: boarding, how a passenger
 * goes home, and the return departure. The link token is the credential;
 * it resolves to exactly one route, and every write refuses anyone not
 * booked on it. A demo link saves nothing.
 */
type Result = { ok: boolean; message?: string };

async function captainRoute(token: string): Promise<{ route: busTransport.IBusRoute } | Result> {
  const found = await busTransport.findRouteByCaptainPageToken(token);
  if (!found) {
    return {
      ok: false,
      message: token.startsWith("s.")
        ? "Ez a link lejárt. Nyisd meg újra a „Saját regisztrációm” oldalról, vagy használd az e-mailben kapott linket."
        : "Ez a link már nem érvényes. Kérj újat a szervezőtől.",
    };
  }
  if (found.demo) return { ok: false, message: "Bemutató link: itt semmi nem mentődik." };
  if (!(await resolveModules({ eventId: String(found.route.eventId) })).isOn(BUS_TRANSPORT)) return { ok: false, message: "A buszos funkció ki van kapcsolva." };
  return { route: found.route };
}

async function run(token: string, label: string, fn: (route: busTransport.IBusRoute) => Promise<void>): Promise<Result> {
  try {
    const found = await captainRoute(token);
    if (!("route" in found)) return found;
    await fn(found.route);
    revalidatePath(`/captain/${token}`);
    return { ok: true };
  } catch (error) {
    if (error instanceof ActionError) return { ok: false, message: error.message };
    console.error(`[${label}]`, error);
    return { ok: false, message: "Nem sikerült menteni. Próbáld újra." };
  }
}

export async function captainSetBoardingAction(
  token: string,
  attendeeKey: string,
  leg: "outbound" | "return",
  status: "boarded" | "not_boarded" | null,
): Promise<Result> {
  if (!["outbound", "return"].includes(leg)) return { ok: false, message: "Ismeretlen út." };
  if (status !== null && !["boarded", "not_boarded"].includes(status)) return { ok: false, message: "Ismeretlen állapot." };
  return run(token, "captainSetBoardingAction", (route) => busTransport.setBoarding(route, attendeeKey, leg, status, `captain:${route.code}`));
}

export async function captainSetReturnModeAction(token: string, attendeeKey: string, mode: "bus" | "own" | null): Promise<Result> {
  if (mode !== null && !(busTransport.returnModes as readonly string[]).includes(mode)) return { ok: false, message: "Ismeretlen állapot." };
  return run(token, "captainSetReturnModeAction", (route) => busTransport.setReturnMode(route, attendeeKey, mode, `captain:${route.code}`));
}

/** The captain picks a time; they can change it but not clear it (it's required). */
export async function captainSetReturnTimeAction(token: string, time: string | null): Promise<Result> {
  if (!time) return { ok: false, message: "Válaszd ki a visszaindulás idejét." };
  return run(token, "captainSetReturnTimeAction", async (route) => {
    await busTransport.setReturnTime(route, time, `captain:${route.code}`);
  });
}
