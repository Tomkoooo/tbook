"use client";

import { useActionState } from "react";
import { LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { checkInFromRosterAction, type ScanActionResult } from "@/app/(admin)/admin/actions";
import { useDeviceGate } from "./device-gate";

const NO_GATES: readonly string[] = [];

/** One tap admits a guest found by name or registration number (no QR at hand). Sends the device's entrance, like a scan. */
export function RosterCheckInButton({ eventId, voucherId, gates = NO_GATES }: { eventId: string; voucherId: string; gates?: readonly string[] }) {
  const [gate] = useDeviceGate(eventId, gates);
  const [state, action, pending] = useActionState(async (): Promise<ScanActionResult> => checkInFromRosterAction(eventId, voucherId, gate || null), null);
  return (
    <form action={action} className="flex items-center justify-end gap-2">
      {state && !state.ok ? <span className="text-destructive text-xs">{state.message}</span> : null}
      <Button type="submit" size="sm" disabled={pending}>
        <LogIn /> {pending ? "…" : "Check in"}
      </Button>
    </form>
  );
}
