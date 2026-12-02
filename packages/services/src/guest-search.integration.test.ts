import { MongoMemoryServer } from "mongodb-memory-server";
import { Types } from "mongoose";
import { BookingModel, EventGroupModel, EventModel, OrganizationModel, VoucherModel, dbConnect, dbDisconnectAll, type IVoucher } from "@tbook/db";
import type { AttendeeFieldDef } from "@tbook/schemas";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listAttendeesForOrg } from "./attendee-admin-service";
import { listBookingsForOrg, streamBookingExportCsv } from "./booking-admin-service";
import { checkInVoucherByIdAsAdmin, listCheckInRosterForOrg, scanVoucherAsAdmin } from "./voucher-admin-service";

/**
 * T-3: a guest registered inside a colleague's booking (MVM: Megyeri Zoltán,
 * 2nd guest of Borics László's booking) must be found by every admin search
 * and be checked in on their own.
 */
describe("finding guests inside other people's bookings", () => {
  let mongod: MongoMemoryServer;
  let orgId: string;
  let otherOrgId: string;
  let groupId: string;
  let eventId: string;

  const field = (key: string, label: string, type: AttendeeFieldDef["type"] = "text") => ({ key, label, type, required: false, helpText: "", sortOrder: 0 });
  const schema = [field("vezeteknev", "Vezetéknév"), field("keresztnev", "Keresztnév"), field("email", "E-mail", "email"), field("torzsszam", "Törzsszám"), field("parkolas", "Parkolás", "checkbox")];

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await dbConnect(mongod.getUri());
  });

  afterAll(async () => {
    await dbDisconnectAll();
    await mongod?.stop();
  });

  beforeEach(async () => {
    await Promise.all([BookingModel.deleteMany({}), EventModel.deleteMany({}), EventGroupModel.deleteMany({}), OrganizationModel.deleteMany({}), VoucherModel.deleteMany({})]);
    const apiKeyFields = { apiKeyHash: "hash", apiKeyHint: "tbk_xxxx", apiKeyCreatedAt: new Date() };
    const org = await OrganizationModel.create({ name: "MVM", slug: "mvm", status: "active" });
    const otherOrg = await OrganizationModel.create({ name: "Rival", slug: "rival", status: "active" });
    orgId = String(org._id);
    otherOrgId = String(otherOrg._id);
    const group = await EventGroupModel.create({ name: "Évzáró", organizationId: org._id, status: "active", ...apiKeyFields });
    groupId = String(group._id);
    const event = await EventModel.create({
      groupId: group._id,
      organizationId: org._id,
      name: "Évzáró 2026",
      status: "active",
      startDate: new Date("2026-12-01"),
      endDate: new Date("2026-12-02"),
      ticketFeeHuf: 0,
      capacity: 100,
      soldGuestCount: 0,
      attendeeFieldSchema: schema,
    });
    eventId = String(event._id);
  });

  type Person = { last: string; first: string; email: string; id: string | number; reg: string };
  const borics: Person = { last: "Borics", first: "László", email: "borics.laszlo@mvm.hu", id: "64000100", reg: "AB12-CD34" };
  const megyeri: Person = { last: "Megyeri", first: "Zoltán", email: "megyeri.zoltan@mvm.hu", id: "64000269", reg: "WT50-HNEG" };

  /** A booking with these guests, and (unless pending) one voucher per guest — like the real pipeline issues them. */
  async function seedBooking(booker: { name: string; email: string }, guests: Person[], opts: { status?: string; registrationNumber?: string; org?: string; group?: string } = {}) {
    const status = opts.status ?? "paid";
    const bookingDoc: Record<string, unknown> = {
      organizationId: new Types.ObjectId(opts.org ?? orgId),
      groupId: new Types.ObjectId(opts.group ?? groupId),
      eventId: new Types.ObjectId(eventId),
      eventName: "Évzáró 2026",
      customer: { name: booker.name, email: booker.email, phone: "+3611234567" },
      attendeeFieldSchema: schema,
      attendees: guests.map((guest) => ({
        id: `att-${guest.reg}`,
        registrationNumber: guest.reg,
        fields: { vezeteknev: guest.last, keresztnev: guest.first, email: guest.email, torzsszam: guest.id, parkolas: "Igen" },
      })),
      guests: guests.length,
      quote: { guests: guests.length, ticketSubtotalHuf: 0, totalHuf: 0 },
      totalHuf: 0,
      status,
      registrationNumber: opts.registrationNumber ?? null,
    };
    const booking = await BookingModel.create(bookingDoc);
    const vouchers: IVoucher[] =
      status === "pending"
        ? []
        : await VoucherModel.create(
            guests.map((guest, index): Record<string, unknown> => ({
              organizationId: booking.organizationId,
              eventId: booking.eventId,
              bookingId: booking._id,
              attendeeIndex: index,
              registrationNumber: guest.reg,
              token: `tok-${guest.reg}-${String(booking._id)}`,
              status: status === "cancelled" ? "void" : "active",
              displayName: `${guest.last} ${guest.first}`,
              attendeeFields: { vezeteknev: guest.last, keresztnev: guest.first, email: guest.email, torzsszam: guest.id, parkolas: "Igen" },
              eventSnapshot: { name: "Évzáró 2026", startDate: new Date("2026-12-01"), endDate: new Date("2026-12-02") },
            })),
          );
    return { booking, vouchers };
  }

  describe("bookings list", () => {
    beforeEach(async () => {
      await seedBooking({ name: "Borics László", email: borics.email }, [borics, megyeri], { registrationNumber: "PTS2-Y0XG" });
      await seedBooking({ name: "Kiss Anna", email: "kiss.anna@mvm.hu" }, [{ last: "Kiss", first: "Anna", email: "kiss.anna@mvm.hu", id: "64000300", reg: "KK11-AA22" }]);
    });

    it("finds the 2nd guest of a colleague's booking by name, accents, e-mail, employee ID and registration number", async () => {
      for (const search of ["Megyeri", "megyeri zoltan", "ZOLTÁN MEGYERI", "64000269", "WT50-HNEG", "wt50hneg", "megyeri.zoltan@mvm.hu"]) {
        const result = await listBookingsForOrg(orgId, { search });
        expect(result.total, search).toBe(1);
        expect(result.bookings[0]!.customer.name, search).toBe("Borics László");
        expect(result.searchMatches[String(result.bookings[0]!._id)], search).toEqual([
          { attendeeIndex: 1, name: "Megyeri Zoltán", registrationNumber: "WT50-HNEG", ticketStatus: "active", tags: [], matchedBy: ["search"] },
        ]);
      }
    });

    it("finds a team-roster member and names the team they are in", async () => {
      const memberSchema = [field("jatekos", "Játékos neve"), field("szovetsegi", "Szövetségi szám")];
      await EventModel.updateOne({ _id: eventId }, { teamMemberFieldSchema: memberSchema });
      await BookingModel.create({
        organizationId: new Types.ObjectId(orgId),
        groupId: new Types.ObjectId(groupId),
        eventId: new Types.ObjectId(eventId),
        eventName: "Évzáró 2026",
        customer: { name: "Nagy Péter", email: "nagy.peter@example.com", phone: "+3611234567" },
        attendeeFieldSchema: schema,
        teamMemberFieldSchema: memberSchema,
        attendees: [{ id: "att-team", registrationNumber: "TM11-TM22", fields: { vezeteknev: "Csapat", keresztnev: "Egy" }, members: [{ fields: { jatekos: "Kovács Éva", szovetsegi: "HU-778" } }, { fields: { jatekos: "Tóth Ádám", szovetsegi: "HU-779" } }] }],
        guests: 1,
        quote: { guests: 1, ticketSubtotalHuf: 0, totalHuf: 0 },
        totalHuf: 0,
        status: "paid",
        registrationNumber: null,
      });
      for (const search of ["kovacs eva", "Tóth", "HU-779"]) {
        const result = await listBookingsForOrg(orgId, { search });
        expect(result.total, search).toBe(1);
        const [match] = result.searchMatches[String(result.bookings[0]!._id)] ?? [];
        expect(match?.memberName, search).toBe(search === "kovacs eva" ? "Kovács Éva" : "Tóth Ádám");
      }
      // Another organization never sees this team.
      expect((await listBookingsForOrg(otherOrgId, { search: "Kovács Éva" })).total).toBe(0);
    });

    it("still finds a booking by the booker and by the booking's own registration number", async () => {
      const byBooker = await listBookingsForOrg(orgId, { search: "borics laszlo" });
      expect(byBooker.total).toBe(1);
      // Borics is also the 1st guest, so that guest is the match.
      expect(byBooker.searchMatches[String(byBooker.bookings[0]!._id)]?.map((match) => match.attendeeIndex)).toEqual([0]);

      const byBooking = await listBookingsForOrg(orgId, { search: "pts2y0xg" });
      expect(byBooking.total).toBe(1);
      expect(byBooking.searchMatches[String(byBooking.bookings[0]!._id)]).toBeUndefined();
    });

    it("needs every word to match the same guest, not words spread over two people", async () => {
      expect((await listBookingsForOrg(orgId, { search: "Megyeri Anna" })).total).toBe(0);
    });

    it("lists every booking the person is in, cancelled ones too, with their status", async () => {
      await seedBooking({ name: "Megyeri Zoltán", email: megyeri.email }, [megyeri], { status: "cancelled" });
      await seedBooking({ name: "Megyeri Zoltán", email: megyeri.email }, [megyeri], { status: "pending" });

      const result = await listBookingsForOrg(orgId, { search: "megyeri zoltan" });
      expect(result.total).toBe(3);
      expect(result.bookings.map((booking) => booking.status).sort()).toEqual(["cancelled", "paid", "pending"]);
      const statuses = result.bookings.map((booking) => result.searchMatches[String(booking._id)]?.[0]?.ticketStatus);
      expect(statuses.sort()).toEqual(["active", "void", null].sort());
    });

    it("finds an employee ID stored as a number (spreadsheet import)", async () => {
      await seedBooking({ name: "Import Elek", email: "import@mvm.hu" }, [{ last: "Import", first: "Elek", email: "import@mvm.hu", id: 64000999, reg: "MM33-NN44" }], { status: "confirmed" });
      expect((await listBookingsForOrg(orgId, { search: "64000999" })).total).toBe(1);
    });

    it("searches inside the one event too, and never across organizations", async () => {
      expect((await listBookingsForOrg(orgId, { search: "64000269", eventId })).total).toBe(1);
      expect((await listBookingsForOrg(otherOrgId, { search: "64000269" })).total).toBe(0);
    });

    it("the CSV export applies the same search", async () => {
      let csv = "";
      for await (const chunk of streamBookingExportCsv(orgId, { search: "megyeri.zoltan@mvm.hu" })) csv += chunk;
      expect(csv.trim().split("\n")).toHaveLength(2);
      expect(csv).toContain("Borics László");
    });
  });

  describe("attendees list", () => {
    it("finds the guest by accent-free name, e-mail and employee ID", async () => {
      await seedBooking({ name: "Borics László", email: borics.email }, [borics, megyeri]);
      for (const search of ["megyeri zoltan", "megyeri.zoltan@mvm.hu", "64000269", "wt50hneg"]) {
        const result = await listAttendeesForOrg(orgId, { search, withBreakdown: false });
        expect(result.rows.map((row) => row.name), search).toEqual(["Megyeri Zoltán"]);
        expect(result.rows[0]!.buyer).toBe("Borics László");
      }
    });
  });

  describe("check-in", () => {
    it("finds the 2nd guest on the roster by name, e-mail and employee ID, and checks in only them", async () => {
      const { vouchers } = await seedBooking({ name: "Borics László", email: borics.email }, [borics, megyeri]);
      for (const search of ["megyeri zoltan", "megyeri.zoltan@mvm.hu", "64000269", "WT50HNEG"]) {
        const roster = await listCheckInRosterForOrg(orgId, eventId, { search });
        expect(roster.vouchers.map((voucher) => voucher.displayName), search).toEqual(["Megyeri Zoltán"]);
        expect(roster.bookers[String(roster.vouchers[0]!.bookingId)]).toBe("Borics László");
      }

      const roster = await listCheckInRosterForOrg(orgId, eventId, { search: "64000269" });
      const outcome = await checkInVoucherByIdAsAdmin(orgId, eventId, String(roster.vouchers[0]!._id), { userId: "door" });
      expect(outcome.result).toBe("valid");

      const after = await VoucherModel.find({ bookingId: vouchers[0]!.bookingId }).sort({ attendeeIndex: 1 }).lean();
      expect(after.map((voucher) => voucher.status)).toEqual(["active", "checked_in"]);
    });

    it("admits the 2nd guest by their own QR code, and only them", async () => {
      const { vouchers } = await seedBooking({ name: "Borics László", email: borics.email }, [borics, megyeri]);
      const outcome = await scanVoucherAsAdmin(orgId, vouchers[1]!.token, { eventId, day: "any" });
      expect(outcome.result).toBe("valid");
      expect(outcome.voucher?.displayName).toBe("Megyeri Zoltán");
      const after = await VoucherModel.find({ bookingId: vouchers[0]!.bookingId }).sort({ attendeeIndex: 1 }).lean();
      expect(after.map((voucher) => voucher.status)).toEqual(["active", "checked_in"]);
    });

    it("admits the 2nd guest by their registration number typed at the door", async () => {
      await seedBooking({ name: "Borics László", email: borics.email }, [borics, megyeri]);
      const outcome = await scanVoucherAsAdmin(orgId, "wt50hneg", { eventId, day: "any" });
      expect(outcome.result).toBe("valid");
      expect(outcome.voucher?.displayName).toBe("Megyeri Zoltán");
      expect((await listCheckInRosterForOrg(orgId, eventId)).checkedIn).toBe(1);
    });
  });
});
