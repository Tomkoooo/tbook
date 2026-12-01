import { MongoMemoryServer } from "mongodb-memory-server";
import { BookingModel, EventModel, dbConnect, dbDisconnectAll } from "@tbook/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelBooking, createPendingBooking, expireBooking } from "./booking-service";
import { cancelBookingAttendee } from "./registration-changes";

/**
 * T-1: the event limit counts guests (attendees), not bookings. A booking
 * of 3 guests uses 3 places, cancelling one of them frees exactly one, and
 * no race may give the same places back twice (that drove the counter
 * below the real guest count, so the event let in more than its limit).
 */
const customer = { name: "Kovács Anna", email: "anna@example.com", phone: "+36301234567", note: "" };
const schema = [{ key: "name", label: "Név", type: "text" as const, required: true, sortOrder: 0 }];
const guests = (n: number) => Array.from({ length: n }, (_, i) => ({ fields: { name: `Vendég ${i + 1}` } }));

async function createEvent(capacity: number | null) {
  return EventModel.create({
    name: "MVM teszt",
    status: "active",
    startDate: new Date(Date.now() - 86_400_000),
    endDate: new Date(Date.now() + 86_400_000),
    ticketFeeHuf: 0,
    ticketFeeMode: "per_person",
    ticketPriceBasis: "gross",
    ticketVatPercent: 27,
    capacity,
    registrationUnit: "person",
    attendeeFieldSchema: schema,
  });
}

const book = (eventId: string, n: number) => createPendingBooking({ eventId, guests: n, customer, attendees: guests(n) });
const sold = async (eventId: string) => (await EventModel.findById(eventId))!.soldGuestCount;

describe("guest-based capacity", () => {
  let mongod: MongoMemoryServer;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await dbConnect(mongod.getUri());
  });
  afterAll(async () => {
    await dbDisconnectAll();
    await mongod?.stop();
  });
  beforeEach(async () => {
    await Promise.all([EventModel.deleteMany({}), BookingModel.deleteMany({})]);
  });

  it("a 3-guest booking uses 3 of 4 places: a 2-guest one is refused, a 1-guest one fits", async () => {
    const id = String((await createEvent(4))._id);
    await book(id, 3);
    expect(await sold(id)).toBe(3);

    await expect(book(id, 2)).rejects.toMatchObject({ code: "capacity_full" });
    expect(await sold(id)).toBe(3);

    await book(id, 1);
    expect(await sold(id)).toBe(4);
    await expect(book(id, 1)).rejects.toMatchObject({ code: "capacity_full" });
  });

  it("cancelling one guest of a 3-guest booking frees exactly one place", async () => {
    const id = String((await createEvent(4))._id);
    const booking = await book(id, 3);
    await BookingModel.updateOne({ _id: booking._id }, { $set: { status: "confirmed" } });
    await book(id, 1);
    expect(await sold(id)).toBe(4);

    await cancelBookingAttendee(String(booking._id), 1, { by: "admin:test" });
    expect(await sold(id)).toBe(3);
    expect((await BookingModel.findById(booking._id))!.guests).toBe(2);

    await book(id, 1);
    await expect(book(id, 1)).rejects.toMatchObject({ code: "capacity_full" });
  });

  it("two parallel reservations at the edge: only the one that fits gets in", async () => {
    const id = String((await createEvent(4))._id);
    await book(id, 3);

    const results = await Promise.allSettled([book(id, 1), book(id, 1)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await sold(id)).toBe(4);
    expect(await BookingModel.countDocuments({ eventId: id })).toBe(2);
  });

  it("parallel multi-guest bookings never exceed the guest limit", async () => {
    const id = String((await createEvent(10))._id);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => book(id, 3)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(await sold(id)).toBe(9);
    const live = await BookingModel.aggregate([{ $match: { eventId: (await EventModel.findById(id))!._id } }, { $group: { _id: null, g: { $sum: "$guests" } } }]);
    expect(live[0].g).toBe(9);
  });

  it("two parallel cancellations of one booking give its places back once", async () => {
    const id = String((await createEvent(5))._id);
    const target = await book(id, 3);
    await book(id, 2);

    await Promise.allSettled([cancelBooking(String(target._id)), cancelBooking(String(target._id))]);
    expect((await BookingModel.findById(target._id))!.status).toBe("cancelled");
    expect(await sold(id)).toBe(2);
  });

  it("an expiry racing a cancellation releases the places once", async () => {
    const id = String((await createEvent(5))._id);
    const target = await book(id, 3);
    await book(id, 2);

    await Promise.allSettled([expireBooking(String(target._id)), cancelBooking(String(target._id))]);
    expect(["expired", "cancelled"]).toContain((await BookingModel.findById(target._id))!.status);
    expect(await sold(id)).toBe(2);
  });

  it("an expiry arriving after the payment leaves the paid booking and its places alone", async () => {
    const id = String((await createEvent(5))._id);
    const target = await book(id, 3);
    await BookingModel.updateOne({ _id: target._id }, { $set: { status: "paid" } });

    const result = await expireBooking(String(target._id));
    expect(result?.status).toBe("paid");
    expect(await sold(id)).toBe(3);
  });

  it("an event without a cap still counts its guests", async () => {
    const id = String((await createEvent(null))._id);
    const booking = await book(id, 3);
    await book(id, 2);
    expect(await sold(id)).toBe(5);
    await cancelBooking(String(booking._id));
    expect(await sold(id)).toBe(2);
  });
});
