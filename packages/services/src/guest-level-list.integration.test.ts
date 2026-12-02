import { MongoMemoryServer } from "mongodb-memory-server";
import { Types } from "mongoose";
import { BookingModel, EventGroupModel, EventModel, GuestTagRuleModel, OrganizationModel, VoucherModel, dbConnect, dbDisconnectAll } from "@tbook/db";
import type { AttendeeFieldDef } from "@tbook/schemas";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditGuestTag, listAttendeesForOrg } from "./attendee-admin-service";
import { listBookingsForOrg, streamBookingExportCsv } from "./booking-admin-service";

/**
 * T-4 (MVM, "53 matching / 65 guests"): a tag filter picks guests. The
 * bookings list shows the bookings holding them and names them, the counts
 * are guests that carry the tag (not every guest of those bookings), the
 * export agrees, and the guest list shows them one row each.
 */
describe("guest-level filters and counts", () => {
  let mongod: MongoMemoryServer;
  let orgId: string;
  let otherOrgId: string;
  let eventId: string;
  let groupId: string;
  let otherEventId: string;

  const field = (key: string, label: string, extra: Partial<AttendeeFieldDef> = {}) => ({ key, label, type: "text" as const, required: false, helpText: "", sortOrder: 0, ...extra });
  const schema = [field("nev", "Név"), field("torzsszam", "Törzsszám", { identifier: true })];

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await dbConnect(mongod.getUri());
  });

  afterAll(async () => {
    await dbDisconnectAll();
    await mongod?.stop();
  });

  type Guest = { name: string; id: string; tags?: string[]; checkedIn?: boolean };

  async function seedBooking(guests: Guest[], opts: { isTest?: boolean; status?: string; org?: string; event?: string } = {}) {
    const status = opts.status ?? "confirmed";
    const bookingDoc: Record<string, unknown> = {
      organizationId: new Types.ObjectId(opts.org ?? orgId),
      groupId: opts.org ? undefined : new Types.ObjectId(groupId),
      eventId: new Types.ObjectId(opts.event ?? eventId),
      eventName: "Hálózatok Ünnepe",
      customer: { name: guests[0]!.name, email: `${guests[0]!.id}@example.com`, phone: "+36" },
      attendeeFieldSchema: schema,
      attendees: guests.map((guest, index) => ({ id: `a-${guest.id}`, registrationNumber: `R${guest.id}-${index}`, fields: { nev: guest.name, torzsszam: guest.id }, tags: guest.tags ?? [] })),
      guests: guests.length,
      quote: { guests: guests.length, ticketSubtotalHuf: 0, totalHuf: 0 },
      totalHuf: 0,
      status,
      isTest: Boolean(opts.isTest),
      registrationNumber: `B-${guests[0]!.id}`,
    };
    const booking = await BookingModel.create(bookingDoc);
    await VoucherModel.create(
      guests.map((guest, index): Record<string, unknown> => ({
        organizationId: booking.organizationId,
        eventId: booking.eventId,
        bookingId: booking._id,
        attendeeIndex: index,
        registrationNumber: `R${guest.id}-${index}`,
        token: `tok-${guest.id}-${String(booking._id)}`,
        status: status === "cancelled" ? "void" : guest.checkedIn ? "checked_in" : "active",
        displayName: guest.name,
        tags: guest.tags ?? [],
        attendeeFields: { nev: guest.name, torzsszam: guest.id },
        isTest: Boolean(opts.isTest),
        eventSnapshot: { name: "Hálózatok Ünnepe", startDate: new Date("2026-12-04"), endDate: new Date("2026-12-04") },
      })),
    );
    return booking;
  }

  beforeEach(async () => {
    await Promise.all([BookingModel.deleteMany({}), EventModel.deleteMany({}), EventGroupModel.deleteMany({}), OrganizationModel.deleteMany({}), VoucherModel.deleteMany({}), GuestTagRuleModel.deleteMany({})]);
    const org = await OrganizationModel.create({ name: "MVM", slug: "mvm", status: "active" });
    const other = await OrganizationModel.create({ name: "Other", slug: "other", status: "active" });
    orgId = String(org._id);
    otherOrgId = String(other._id);
    const group = await EventGroupModel.create({ name: "DSO", organizationId: org._id, status: "active", apiKeyHash: "h", apiKeyHint: "tbk_x", apiKeyCreatedAt: new Date() });
    groupId = String(group._id);
    const event = await EventModel.create({
      groupId: group._id,
      organizationId: org._id,
      name: "Hálózatok Ünnepe",
      status: "active",
      startDate: new Date("2026-12-04"),
      endDate: new Date("2026-12-04"),
      ticketFeeHuf: 0,
      capacity: 500,
      soldGuestCount: 0,
      attendeeFieldSchema: schema,
    });
    eventId = String(event._id);
    const otherEvent = await EventModel.create({ organizationId: other._id, name: "Other event", status: "active", startDate: new Date("2026-12-04"), endDate: new Date("2026-12-04"), ticketFeeHuf: 0, capacity: 10, soldGuestCount: 0, attendeeFieldSchema: schema });
    otherEventId = String(otherEvent._id);

    // A family booking: only the 2nd guest is an awardee.
    await seedBooking([{ name: "Kovács Béla", id: "100" }, { name: "Nagy Éva", id: "101", tags: ["Díjazott"] }, { name: "Szabó Ede", id: "102" }]);
    // A team booking: two awardees, one already checked in.
    await seedBooking([{ name: "Tóth Anna", id: "200", tags: ["Díjazott"], checkedIn: true }, { name: "Varga Pál", id: "201", tags: ["Díjazott"] }]);
    // A single awardee tagged by hand (no tag-list row).
    await seedBooking([{ name: "Kiss Imre", id: "300", tags: ["Díjazott"] }]);
    // Nobody tagged.
    await seedBooking([{ name: "Fekete Gábor", id: "400" }, { name: "Fehér Lili", id: "401" }]);
    // A test booking with an awardee: listed, but never counted.
    await seedBooking([{ name: "Teszt Elek", id: "900", tags: ["Díjazott"] }], { isTest: true });
    // Another organization's awardee must never appear.
    await seedBooking([{ name: "Idegen Ödön", id: "999", tags: ["Díjazott"] }], { org: otherOrgId, event: otherEventId });

    await GuestTagRuleModel.create([
      { organizationId: org._id, eventId: event._id, value: "101", tags: ["Díjazott"] },
      { organizationId: org._id, eventId: event._id, value: "200", tags: ["Díjazott"] },
      { organizationId: org._id, eventId: event._id, value: "201", tags: ["Díjazott"] },
      // On the client's list with a wrong ID: no guest answered it.
      { organizationId: org._id, eventId: event._id, value: "777", tags: ["Díjazott"] },
    ]);
  });

  it("counts the tagged guests, not every guest of the bookings holding them", async () => {
    const result = await listBookingsForOrg(orgId, { eventId, tag: "Díjazott" });
    // 4 bookings listed (incl. the test one, shown with a TESZT badge), the counts leave the test booking out.
    expect(result.total).toBe(4);
    expect(result.guestTotals).toEqual({ guests: 4, bookings: 3, byGuestFilter: true });
    // The old tile summed booking.guests: 3 + 2 + 1 = 6 — the "65 guests" bug.
    expect(result.paidGuests).toBe(6);
  });

  it("names the matching guest of each booking, with position and tags", async () => {
    const result = await listBookingsForOrg(orgId, { eventId, tag: "Díjazott" });
    const family = result.bookings.find((booking) => booking.registrationNumber === "B-100")!;
    const matches = result.searchMatches[String(family._id)]!;
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ attendeeIndex: 1, name: "Nagy Éva", tags: ["Díjazott"], matchedBy: ["tag"] });
    const team = result.bookings.find((booking) => booking.registrationNumber === "B-200")!;
    expect(result.searchMatches[String(team._id)]!.map((match) => match.name)).toEqual(["Tóth Anna", "Varga Pál"]);
  });

  it("combines tag and check-in on the same guest", async () => {
    const inside = await listBookingsForOrg(orgId, { eventId, tag: "Díjazott", checkIn: "in" });
    expect(inside.total).toBe(1);
    expect(inside.guestTotals).toMatchObject({ guests: 1, bookings: 1 });
    expect(Object.values(inside.searchMatches).flat().map((match) => match.name)).toEqual(["Tóth Anna"]);
    const expected = await listBookingsForOrg(orgId, { eventId, tag: "Díjazott", checkIn: "not_in" });
    expect(expected.guestTotals).toMatchObject({ guests: 3, bookings: 3 });
  });

  it("with a search too, names the guest the search hit among the tagged ones", async () => {
    const result = await listBookingsForOrg(orgId, { eventId, tag: "Díjazott", search: "varga" });
    expect(result.total).toBe(1);
    expect(Object.values(result.searchMatches).flat().map((match) => [match.name, match.matchedBy])).toEqual([["Varga Pál", ["search", "tag"]]]);
  });

  it("without a guest filter, counts the guests of paid + confirmed bookings", async () => {
    const result = await listBookingsForOrg(orgId, { eventId });
    expect(result.guestTotals).toEqual({ guests: 8, bookings: 4, byGuestFilter: false });
  });

  it("exports the same bookings, naming who matched", async () => {
    let csv = "";
    for await (const chunk of streamBookingExportCsv(orgId, { eventId, tag: "Díjazott" })) csv += chunk;
    const lines = csv.trim().split("\n");
    expect(lines[0]).toContain("attendeeNames,guestTags,matchingGuests");
    // Exports leave test bookings out, like before.
    expect(lines).toHaveLength(1 + 3);
    const family = lines.find((line) => line.includes("Kovács Béla"))!;
    expect(family).toContain("Kovács Béla; Nagy Éva; Szabó Ede");
    expect(family).toContain("Nagy Éva: Díjazott");
    expect(family.endsWith(",Nagy Éva")).toBe(true);
    expect(csv).not.toContain("Fekete Gábor");
    expect(csv).not.toContain("Idegen Ödön");
  });

  it("the guest list shows exactly the tagged guests, with their booking", async () => {
    const result = await listAttendeesForOrg(orgId, { eventId, tags: ["Díjazott"], pageSize: 50 });
    expect(result.rows.map((row) => row.name).sort()).toEqual(["Kiss Imre", "Nagy Éva", "Teszt Elek", "Tóth Anna", "Varga Pál"]);
    expect(result.total).toBe(5);
    expect(result.bookings).toBe(4);
    const nagy = result.rows.find((row) => row.name === "Nagy Éva")!;
    expect(nagy).toMatchObject({ bookingRegistrationNumber: "B-100", position: 2, guestsInBooking: 3, buyer: "Kovács Béla" });
  });

  it("explains why guests carry a tag: tag-list rows, other ways, rows waiting", async () => {
    const audit = await auditGuestTag(orgId, eventId, "Díjazott");
    expect(audit.identifierLabel).toBe("Törzsszám");
    expect(audit.ruleCount).toBe(4);
    const byName = new Map(audit.tagged.map((guest) => [guest.name, guest]));
    expect(byName.get("Nagy Éva")).toMatchObject({ ruleValue: "101", position: 2 });
    expect(byName.get("Kiss Imre")).toMatchObject({ ruleValue: null, identifier: "300" });
    expect(audit.waiting).toEqual(["777"]);
    await expect(auditGuestTag(otherOrgId, eventId, "Díjazott")).rejects.toThrow(/not found/i);
  });
});
