"use client";

import { HelpRequestButton } from "@/components/help-request-button";
import { requestHelpAction } from "@/app/(admin)/admin/help-actions";
import { useDeviceGate } from "./device-gate";

/** Floating "Segítség kell" on the check-in screen: the place is the device's Bejárat (typed in when none is set). */
export function CheckInHelp({ eventId, gates }: { eventId: string; gates: readonly string[] }) {
  const [gate] = useDeviceGate(eventId, gates);
  return <HelpRequestButton place={gate ? `Bejárat ${gate}` : ""} send={(place) => requestHelpAction(eventId, place, "check-in")} />;
}
