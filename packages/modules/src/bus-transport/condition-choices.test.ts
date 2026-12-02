import { describe, expect, it } from "vitest";
import { busConditionChoices } from "./service";

const at = (hh: number, mm: number) => new Date(Date.UTC(2026, 11, 4, hh - 1, mm));
const route = (id: string, extra: Record<string, unknown> = {}) => ({ _id: id, city: "Szeged", code: "B03", pickupPoint: "Mars tér", departureAt: at(15, 30), stops: [], active: true, ...extra }) as never;

describe("bus options for email conditions", () => {
  it("a bus without stops is one option; its waitlist and the plain waitlist follow", () => {
    expect(busConditionChoices([route("r1")])).toEqual([
      { label: "Szeged – Mars tér (B03), 15:30", values: ["r1"] },
      { label: "Waitlist – Szeged (B03)", values: ["waitlist:r1"] },
      { label: "Waitlist – no bus chosen", values: ["waitlist"] },
    ]);
  });

  it("a multi-stop bus is one option for every stop (and the plain id) plus one per stop", () => {
    const stops = [
      { city: "Szombathely", pickupPoint: "Rákóczi utca 23.", departureAt: at(13, 30) },
      { city: "Győr", pickupPoint: "Puskás Tivadar utca 37.", departureAt: at(15, 0) },
    ];
    const options = busConditionChoices([route("r2", { city: "Szombathely–Győr", code: "B01", stops })]);
    expect(options.slice(0, 3)).toEqual([
      { label: "Szombathely–Győr (B01) – every stop", values: ["r2", "r2~0", "r2~1"] },
      { label: "Szombathely – Rákóczi utca 23., indulás 13:30 (Szombathely–Győr, B01)", values: ["r2~0"], indent: true },
      { label: "Győr – Puskás Tivadar utca 37., indulás 15:00 (Szombathely–Győr, B01)", values: ["r2~1"], indent: true },
    ]);
  });

  it("a bus with one stop matches both its answers; an inactive bus is still offered", () => {
    const options = busConditionChoices([route("r3", { active: false, stops: [{ city: "Szeged", pickupPoint: "Mars tér", departureAt: at(15, 30) }] })]);
    expect(options[0]).toEqual({ label: "Szeged – Mars tér, indulás 15:30 (Szeged, B03) – inactive", values: ["r3", "r3~0"] });
  });
});
