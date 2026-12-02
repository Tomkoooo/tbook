import { MongoMemoryServer } from "mongodb-memory-server";
import { Types } from "mongoose";
import { BookingModel, EventGroupModel, EventModel, OrganizationModel, VoucherModel, dbConnect, dbDisconnectAll } from "@tbook/db";
import type { AttendeeFieldDef } from "@tbook/schemas";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../index";
import { EmailDeliveryModel, EventEmailModel } from "./model";
import { countEmailRecipients, startEventEmailSend } from "./service";
import { ensureTicketPerGuestEmail, sendTicketToGuest, ticketPerGuestSummary } from "./ticket-per-guest";

/**
 * T-5: a booking holds several people. Every guest with their own address
 * gets their own ticket, once; the booker's combined mail counts as "has
 * it" for the booker; a guest without an address is listed, not sent to
 * the booker; every send is logged on the voucher.
 */

type Sent = { to: string; subject: string; attachments?: Array<{ filename: string; contentType?: string }> };
const transporterFor = (log: Sent[]) => ({
  sendMail: async (message: Sent) => {
    log.push(message);
    return {} as never;
  },
});

describe("voucher to every guest", () => {
  let mongod: MongoMemoryServer;
  let orgId: string;
  let otherOrgId: string;
  let eventId: string;
  let familyBookingId: string;

  const field = (key: string, label: string, type: AttendeeFieldDef["type"] = "text") => ({ key, label, type, required: false, helpText: "", sortOrder: 0 });
  const schema = [field("nev", "Név"), field("email", "E-mail", "email")];

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await dbConnect(mongod.getUri());
    process.env.EMAIL_HOST = "smtp.test.invalid";
    process.env.EMAIL_USER = "noreply@test.invalid";
    process.env.EMAIL_PASS = "x";
  });
  afterAll(async () => {
    await dbDisconnectAll();
    await mongod?.stop();
  });

  async function seedBooking(booker: { name: string; email: string }, guests: Array<{ name: string; email: string }>, opts: { isTest?: boolean } = {}) {
    const booking = await BookingModel.create({
      organizationId: new Types.ObjectId(orgId),
      eventId: new Types.ObjectId(eventId),
      eventName: "Ünnep",
      customer: { name: booker.name, email: booker.email, phone: "+3611234567" },
      attendeeFieldSchema: schema,
      attendees: guests.map((guest, index) => ({ id: `att-${guest.name}`, registrationNumber: `AB1${index}-CD34`, fields: { nev: guest.name, email: guest.email } })),
      guests: guests.length,
      quote: { guests: guests.length, ticketSubtotalHuf: 0, totalHuf: 0 },
      totalHuf: 0,
      status: "confirmed",
      isTest: Boolean(opts.isTest),
    });
    await VoucherModel.create(
      guests.map((guest, index) => ({
        organizationId: booking.organizationId,
        eventId: booking.eventId,
        bookingId: booking._id,
        attendeeIndex: index,
        token: `tok-${guest.name}-${Math.random().toString(36).slice(2)}`,
        status: "active" as const,
        displayName: guest.name,
        attendeeFields: { nev: guest.name, email: guest.email },
        eventSnapshot: { name: "Ünnep", startDate: new Date("2026-12-12"), endDate: new Date("2026-12-12") },
        isTest: Boolean(opts.isTest),
      })),
    );
    return String(booking._id);
  }

  const voucherOf = async (bookingId: string, attendeeIndex: number) => (await VoucherModel.findOne({ bookingId, attendeeIndex }).lean().exec())!;

  beforeEach(async () => {
    await Promise.all([BookingModel, EventModel, EventGroupModel, OrganizationModel, VoucherModel, EventEmailModel, EmailDeliveryModel].map((m) => (m as unknown as { deleteMany: (q: object) => Promise<unknown> }).deleteMany({})));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const org = await OrganizationModel.create({ name: "ES", slug: `es-${Date.now()}`, status: "active", modules: { "event-emails": { enabled: true } } });
    const other = await OrganizationModel.create({ name: "Other", slug: `other-${Date.now()}`, status: "active" });
    orgId = String(org._id);
    otherOrgId = String(other._id);
    const group = await EventGroupModel.create({ name: "G", organizationId: org._id, status: "active", apiKeyHash: "h", apiKeyHint: "x", apiKeyCreatedAt: new Date() });
    const event = await EventModel.create({
      groupId: group._id,
      organizationId: org._id,
      name: "Ünnep",
      status: "active",
      startDate: new Date("2026-12-12"),
      endDate: new Date("2026-12-12"),
      ticketFeeHuf: 0,
      capacity: 100,
      attendeeFieldSchema: schema,
    });
    eventId = String(event._id);

    // Anna registered herself, Béla (own address) and Cecil (no address): the booking mail reached Anna only.
    familyBookingId = await seedBooking({ name: "Kovács Anna", email: "anna@example.com" }, [
      { name: "Kovács Anna", email: "anna@example.com" },
      { name: "Kovács Béla", email: "BELA@example.com " },
      { name: "Kovács Cecil", email: "" },
    ]);
    await VoucherModel.updateMany(
      { bookingId: familyBookingId },
      { $set: { emailedAt: new Date(), lastSentToEmail: "anna@example.com", lastSentToName: "Kovács Anna" }, $push: { deliveries: { to: "anna@example.com", name: "Kovács Anna", at: new Date(), via: "booking" } } },
    );
    await seedBooking({ name: "Dénes Dóra", email: "dora@example.com" }, [{ name: "Dénes Dóra", email: "dora@example.com" }]);
    await seedBooking({ name: "Teszt", email: "teszt@example.com" }, [{ name: "Teszt Elek", email: "teszt@example.com" }], { isTest: true });
  });

  it("previews who gets their own voucher and who can't", async () => {
    const summary = await ticketPerGuestSummary(orgId, eventId);
    expect(summary).toMatchObject({ guests: 4, reachable: 3, alreadyHaveIt: 1, toSend: 2, noTicket: [], emails: [] });
    expect(summary.noAddress.map((guest) => [guest.name, guest.bookedBy])).toEqual([["Kovács Cecil", "Kovács Anna"]]);
    await expect(ticketPerGuestSummary(otherOrgId, eventId)).rejects.toThrow(/not found/i);
  });

  it("sends each guest their own ticket once, skips who has it, and resends to everyone on request", async () => {
    const email = await ensureTicketPerGuestEmail(orgId, eventId);
    expect(String((await ensureTicketPerGuestEmail(orgId, eventId))._id)).toBe(String(email._id));
    expect(email).toMatchObject({ trigger: "manual", audience: "registered", attachTicket: true, ticketPerGuest: true });
    expect(await countEmailRecipients(orgId, String(email._id))).toBe(3);

    const sent: Sent[] = [];
    await startEventEmailSend(orgId, String(email._id), null, { wait: true, transporter: transporterFor(sent) as never });
    expect(sent.map((message) => message.to).sort()).toEqual(["BELA@example.com", "dora@example.com"]);
    for (const message of sent) expect(message.attachments?.filter((a) => a.contentType === "application/pdf")).toHaveLength(1);
    expect((await EventEmailModel.findById(email._id).lean().exec())!.sendState).toMatchObject({ status: "done", total: 3, sent: 2, skipped: 1 });

    const bela = await voucherOf(familyBookingId, 1);
    expect(bela.deliveries.map((d) => [d.to, d.via])).toEqual([
      ["anna@example.com", "booking"],
      ["BELA@example.com", "event_email"],
    ]);
    expect(bela.lastSentToEmail).toBe("BELA@example.com");
    expect((await voucherOf(familyBookingId, 2)).deliveries).toHaveLength(1); // Cecil: nothing new
    expect((await ticketPerGuestSummary(orgId, eventId)).toSend).toBe(0);

    const again: Sent[] = [];
    await startEventEmailSend(orgId, String(email._id), null, { wait: true, transporter: transporterFor(again) as never });
    expect(again).toEqual([]);

    const forced: Sent[] = [];
    await startEventEmailSend(orgId, String(email._id), null, { wait: true, resendAll: true, transporter: transporterFor(forced) as never });
    expect(forced.map((message) => message.to).sort()).toEqual(["BELA@example.com", "anna@example.com", "dora@example.com"]);
  });

  it("sends one guest their ticket from the booking page, to a typed address when they have none", async () => {
    const sent: Sent[] = [];
    await expect(sendTicketToGuest(orgId, familyBookingId, 2, { transporter: transporterFor(sent) as never })).rejects.toThrow(/no own e-mail/i);
    await expect(sendTicketToGuest(otherOrgId, familyBookingId, 1, { transporter: transporterFor(sent) as never })).rejects.toThrow(/not found/i);

    expect(await sendTicketToGuest(orgId, familyBookingId, 1, { transporter: transporterFor(sent) as never })).toEqual({ sentTo: "BELA@example.com" });
    expect(await sendTicketToGuest(orgId, familyBookingId, 2, { toEmail: "cecil@example.com", transporter: transporterFor(sent) as never })).toEqual({ sentTo: "cecil@example.com" });
    expect(sent.map((message) => message.subject)).toEqual(["Belépőjegyed: Ünnep", "Belépőjegyed: Ünnep"]);
    expect((await voucherOf(familyBookingId, 2)).deliveries.at(-1)).toMatchObject({ to: "cecil@example.com", via: "admin", name: "Kovács Cecil" });
  });
});
