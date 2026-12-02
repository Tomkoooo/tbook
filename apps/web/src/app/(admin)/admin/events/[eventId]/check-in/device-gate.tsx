"use client";

import { useCallback, useSyncExternalStore } from "react";
import { DoorOpen } from "lucide-react";
import { FormField } from "@/components/form-bits";
import { SearchSelect } from "@/components/search-select";

/**
 * The entrance ("Bejárat") this door device stands at, picked once and kept
 * in the browser (localStorage, per event), so a hostess's iPad remembers it
 * across reloads. Every scan and roster check-in from the device sends it;
 * the check-in display at that entrance shows only its own arrivals.
 */

const CHANGE_EVENT = "tbook:device-gate";
const storageKey = (eventId: string) => `tbook.checkin.gate.${eventId}`;

function read(eventId: string): string {
  try {
    return window.localStorage.getItem(storageKey(eventId)) ?? "";
  } catch {
    return "";
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** [gate or "", setGate]. Only gates in `gates` count; a stale stored value reads as "". */
export function useDeviceGate(eventId: string, gates: readonly string[]): [string, (gate: string) => void] {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(eventId),
    () => "",
  );
  const set = useCallback(
    (gate: string) => {
      try {
        if (gate) window.localStorage.setItem(storageKey(eventId), gate);
        else window.localStorage.removeItem(storageKey(eventId));
      } catch {
        // Private mode: the choice lasts until the page is left.
      }
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [eventId],
  );
  return [gates.includes(stored) ? stored : "", set];
}

/** The "Bejárat" picker on the check-in screen (only when the event has entrances set). */
export function DeviceGatePicker({ eventId, gates }: { eventId: string; gates: readonly string[] }) {
  const [gate, setGate] = useDeviceGate(eventId, gates);
  return (
    <FormField
      label="Bejárat (this device)"
      htmlFor="device-gate"
      hint={gate ? `Check-ins from this device show on the „${gate}” display. Kept on this device.` : "Not set: check-ins from this device show on every display. Pick the entrance this device is at."}
    >
      <div className="flex items-center gap-2">
        <DoorOpen className="text-muted-foreground size-5 shrink-0" />
        <SearchSelect id="device-gate" value={gate} onChange={(event) => setGate(event.target.value)}>
          <option value="">— not set —</option>
          {gates.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </SearchSelect>
      </div>
    </FormField>
  );
}
