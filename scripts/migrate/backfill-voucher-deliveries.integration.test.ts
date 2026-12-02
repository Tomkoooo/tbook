import { MongoClient, ObjectId, type Db } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error — plain-JS migration script, deliberately not part of the TS build (see its header).
import { applyDeliveryBackfill, computeDeliveryBackfill } from "./backfill-voucher-deliveries.mjs";

/**
 * T-5: tickets sent before `deliveries` existed get their history, so a
 * "voucher to every guest" send skips who already has theirs.
 */
describe("backfill-voucher-deliveries", () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let db: Db;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    db = client.db("tbook-admin-test");
  });
  afterAll(async () => {
    await client?.close();
    await mongod?.stop();
  });
  beforeEach(async () => {
    await Promise.all(["tbookvouchers", "tbookbookings", "tbookeventemails", "tbookemaildeliveries"].map((name) => db.collection(name).deleteMany({})));
  });

  it("adds the booking e-mail and ticket-carrying event e-mails, once", async () => {
    const eventId = new ObjectId();
    const bookingId = new ObjectId();
    const mailedAt = new Date("2026-11-20T10:00:00Z");
    await db.collection("tbookbookings").insertOne({ _id: bookingId, eventId, attendees: [{ id: "att-a" }, { id: "att-b" }, {}] });
    const [va, vb, vc] = [new ObjectId(), new ObjectId(), new ObjectId()];
    await db.collection("tbookvouchers").insertMany([
      { _id: va, eventId, bookingId, attendeeIndex: 0, emailedAt: mailedAt, lastSentToEmail: "anna@example.com", lastSentToName: "Anna" },
      { _id: vb, eventId, bookingId, attendeeIndex: 1, emailedAt: mailedAt, lastSentToEmail: "anna@example.com", lastSentToName: "Anna" },
      { _id: vc, eventId, bookingId, attendeeIndex: 2, emailedAt: null, lastSentToEmail: null },
    ]);
    const withTicket = new ObjectId();
    const withQr = new ObjectId();
    const plain = new ObjectId();
    await db.collection("tbookeventemails").insertMany([
      { _id: withTicket, eventId, attachTicket: true, body: "<p>Jegy</p>" },
      { _id: withQr, eventId, attachTicket: false, body: "<p>{{ qrCode }}</p>" },
      { _id: plain, eventId, attachTicket: false, body: "<p>Hírlevél</p>" },
    ]);
    const sentAt = new Date("2026-11-21T09:00:00Z");
    await db.collection("tbookemaildeliveries").insertMany([
      { emailId: withTicket, bookingId, recipientKey: "att-b", to: "bela@example.com", name: "Béla", status: "sent", mode: "manual", sentAt },
      { emailId: withQr, bookingId, recipientKey: `${String(bookingId)}:2`, to: "cecil@example.com", name: "Cecil", status: "sent", mode: "auto", sentAt },
      { emailId: withTicket, bookingId, recipientKey: "att-a", to: "anna@example.com", name: "Anna", status: "failed", mode: "manual", sentAt },
      { emailId: plain, bookingId, recipientKey: "att-a", to: "anna@example.com", name: "Anna", status: "sent", mode: "manual", sentAt },
      { emailId: withTicket, bookingId: null, recipientKey: "test:x", to: "x@example.com", name: "", status: "sent", mode: "test", sentAt },
    ]);

    const { changes, fromBooking, fromEventEmails } = await computeDeliveryBackfill(db);
    expect({ vouchers: changes.length, fromBooking, fromEventEmails }).toEqual({ vouchers: 3, fromBooking: 2, fromEventEmails: 2 });
    expect(await applyDeliveryBackfill(db, changes)).toBe(3);

    const deliveries = async (id: ObjectId) => ((await db.collection("tbookvouchers").findOne({ _id: id }))?.deliveries ?? []).map((d: { to: string; via: string }) => `${d.via}:${d.to}`);
    expect(await deliveries(va)).toEqual(["booking:anna@example.com"]);
    expect(await deliveries(vb)).toEqual(["booking:anna@example.com", "event_email:bela@example.com"]);
    expect(await deliveries(vc)).toEqual(["event_email:cecil@example.com"]);

    // Idempotent: a second run adds nothing.
    expect((await computeDeliveryBackfill(db)).changes).toHaveLength(0);
  });

  it("limits to one event", async () => {
    const [mine, other] = [new ObjectId(), new ObjectId()];
    await db.collection("tbookvouchers").insertMany([
      { eventId: mine, bookingId: new ObjectId(), attendeeIndex: 0, emailedAt: new Date(), lastSentToEmail: "a@example.com" },
      { eventId: other, bookingId: new ObjectId(), attendeeIndex: 0, emailedAt: new Date(), lastSentToEmail: "b@example.com" },
    ]);
    expect((await computeDeliveryBackfill(db, { eventId: String(mine) })).changes).toHaveLength(1);
  });
});
