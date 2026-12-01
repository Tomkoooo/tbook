import { describe, expect, it } from "vitest";
import type { IEvent } from "@tbook/db";
import type { AttendeeFieldDef } from "@tbook/schemas";
import { busChangesClosed, dropsBus } from "./service";

const event = { startDate: new Date("2026-12-04T16:00:00Z") } as unknown as IEvent;

describe("busChangesClosed", () => {
  it("has no deadline when unset or unreadable", () => {
    expect(busChangesClosed({}, event)).toBe(false);
    expect(busChangesClosed({ busChangesCloseAt: "soon" }, event)).toBe(false);
  });
  it("closes at the Budapest wall-clock time", () => {
    const config = { busChangesCloseAt: "2026-11-24 16:00" };
    expect(busChangesClosed(config, event, Date.parse("2026-11-24T14:59:59Z"))).toBe(false);
    expect(busChangesClosed(config, event, Date.parse("2026-11-24T15:00:00Z"))).toBe(true);
  });
});

describe("dropsBus", () => {
  const schema = [
    { key: "transzfer", label: "Transzfer", type: "select", required: true, choices: [{ value: "igen", label: "Igen" }, { value: "nem", label: "Nem" }], sortOrder: 0 },
    { key: "busz", label: "Busz", type: "select", required: true, choicesSource: "bus-transport:routes", showWhen: { fieldKey: "transzfer", values: ["igen"] }, sortOrder: 1 },
  ] as AttendeeFieldDef[];
  it("is a drop when the bus answer is hidden or empty", () => {
    expect(dropsBus(schema, { transzfer: "nem", busz: "r1~0" })).toBe(true);
    expect(dropsBus(schema, { transzfer: "igen", busz: "" })).toBe(true);
  });
  it("is not a drop while a bus or a bus-waitlist answer is left", () => {
    expect(dropsBus(schema, { transzfer: "igen", busz: "r2~0" })).toBe(false);
    expect(dropsBus(schema, { transzfer: "igen", busz: "waitlist" })).toBe(false);
  });
  it("is never a drop without a bus question", () => {
    expect(dropsBus([schema[0]!], { transzfer: "nem" })).toBe(false);
  });
});
