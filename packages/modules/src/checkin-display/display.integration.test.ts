import { MongoMemoryServer } from "mongodb-memory-server";
import { Types } from "mongoose";
import { EventModel, OrganizationModel, VoucherModel, dbConnect, dbDisconnectAll } from "@tbook/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import "../index";
import { CheckinDisplayModel } from "./model";
import { CHECKIN_DISPLAY, displayFeed, getDisplay, issueDisplayToken, sendTestGreeting } from "./service";

/** The check-in display: link, counter, greeting feed, nothing private on the wire. */
describe("check-in display", () => {
  let mongod: MongoMemoryServer;
  let orgId: string;
  let eventId: string;
  let otherEventId: string;
  let seq = 0;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await dbConnect(mongod.getUri());
  });
  afterAll(async () => {
    await dbDisconnectAll();
    await mongod?.stop();
  });

  const config = { greeting: "Szia, {{firstName}}!", subGreeting: "{{field.munkaltato}}", counterTarget: "registered" };

  async function makeEvent(modules: Record<string, { enabled: boolean; config?: Record<string, unknown> }>) {
    const event = await EventModel.create({
      organizationId: orgId,
      name: "Hálózatok Ünnepe",
      status: "active",
      startDate: new Date(),
      endDate: new Date(),
      ticketFeeHuf: 0,
      modules,
    });
    return String(event._id);
  }

  async function voucher(event: string, name: string, extra: Record<string, unknown> = {}) {
    seq += 1;
    return VoucherModel.create({
      organizationId: orgId,
      eventId: event,
      bookingId: new Types.ObjectId(),
      attendeeIndex: 0,
      registrationNumber: `REG-${seq}`,
      token: `tok-${seq}-${Math.random()}`,
      status: "active",
      displayName: name,
      attendeeFields: { munkaltato: "MVM Démász", email: `g${seq}@example.com` },
      eventSnapshot: { name: "Hálózatok Ünnepe", startDate: new Date(), endDate: new Date() },
      ...extra,
    });
  }

  const checkIn = (id: Types.ObjectId, at = new Date()) => VoucherModel.updateOne({ _id: id }, { $set: { status: "checked_in", checkedInAt: at } }).exec();

  beforeEach(async () => {
    await Promise.all([EventModel, OrganizationModel, VoucherModel, CheckinDisplayModel].map((m) => (m as unknown as { deleteMany: (q: object) => Promise<unknown> }).deleteMany({})));
    const org = await OrganizationModel.create({ name: "ES", slug: "es", status: "active", modules: { [CHECKIN_DISPLAY]: { enabled: true } } });
    orgId = String(org._id);
    eventId = await makeEvent({ [CHECKIN_DISPLAY]: { enabled: true, config } });
    otherEventId = await makeEvent({ [CHECKIN_DISPLAY]: { enabled: true } });
  });

  const tokenOf = (url: string) => url.split("/display/")[1]!;

  it("issues a link; a new link switches the old one off; the module switch closes it", async () => {
    const first = tokenOf(await issueDisplayToken(orgId, eventId, "u1"));
    expect((await getDisplay(first))?.config.greeting).toBe("Szia, {{firstName}}!");
    const second = tokenOf(await issueDisplayToken(orgId, eventId, "u1"));
    expect(await getDisplay(first)).toBeNull();
    expect(await getDisplay(second)).not.toBeNull();
    expect(await CheckinDisplayModel.countDocuments({ eventId })).toBe(1);

    await EventModel.updateOne({ _id: eventId }, { $set: { [`modules.${CHECKIN_DISPLAY}.enabled`]: false } });
    expect(await getDisplay(second)).toBeNull();
    expect(await displayFeed(second, null)).toBeNull();
    expect(await getDisplay("x".repeat(32))).toBeNull();
    await expect(issueDisplayToken(new Types.ObjectId().toString(), eventId, null)).rejects.toThrow(/not found/i);
  });

  it("counts check-ins, greets arrivals after the cursor, leaves test / removed guests and other events out", async () => {
    const token = tokenOf(await issueDisplayToken(orgId, eventId, null));
    const anna = await voucher(eventId, "Horváthné Kostyó Mónika");
    const bela = await voucher(eventId, "Tóth Béla");
    await voucher(eventId, "Teszt Vendég", { isTest: true, status: "checked_in", checkedInAt: new Date() });
    await voucher(eventId, "Kilépett Vendég", { attendeeIndex: -1, status: "checked_in", checkedInAt: new Date() });
    await voucher(otherEventId, "Más Esemény", { status: "checked_in", checkedInAt: new Date() });

    const opened = (await displayFeed(token, null))!;
    expect(opened).toMatchObject({ count: 0, total: 2, arrivals: [], eventName: "Hálózatok Ünnepe" });

    await checkIn(anna._id);
    const next = (await displayFeed(token, opened.cursor))!;
    expect(next.count).toBe(1);
    expect(next.arrivals).toEqual([{ id: String(anna._id), greeting: "Szia, Mónika!", sub: "MVM Démász", at: expect.any(String) }]);

    // Nothing private on the wire: no registration number, e-mail or raw answers.
    const wire = JSON.stringify(next);
    expect(wire).not.toContain("REG-");
    expect(wire).not.toContain("@example.com");
    expect(wire).not.toContain("Horváthné");

    await checkIn(bela._id);
    const later = (await displayFeed(token, next.cursor))!;
    expect(later.count).toBe(2);
    expect(later.arrivals.map((a) => a.greeting)).toContain("Szia, Béla!");

    // A reverted check-in drops out of the count.
    await VoucherModel.updateOne({ _id: bela._id }, { $set: { status: "active", checkedInAt: null } });
    expect((await displayFeed(token, later.cursor))!.count).toBe(1);
  });

  it("reads a burst in pages, in order", async () => {
    const token = tokenOf(await issueDisplayToken(orgId, eventId, null));
    const opened = (await displayFeed(token, null))!;
    const base = Date.now();
    for (let i = 0; i < 13; i += 1) {
      const v = await voucher(eventId, `Vendég ${String(i).padStart(2, "0")}`);
      await checkIn(v._id, new Date(base + i * 10));
    }
    const page1 = (await displayFeed(token, opened.cursor, new Date(base + 1000)))!;
    expect(page1.arrivals).toHaveLength(10);
    expect(page1.arrivals[0]!.greeting).toBe("Szia, 00!");
    const page2 = (await displayFeed(token, page1.cursor, new Date(base + 1000)))!;
    const seen = new Set(page1.arrivals.map((a) => a.id));
    const fresh = page2.arrivals.filter((a) => !seen.has(a.id)).map((a) => a.greeting);
    expect(fresh).toEqual(["Szia, 10!", "Szia, 11!", "Szia, 12!"]);
  });

  it("shows a test greeting without touching the guests", async () => {
    await expect(sendTestGreeting(orgId, eventId)).rejects.toThrow(/link first/);
    const token = tokenOf(await issueDisplayToken(orgId, eventId, null));
    const opened = (await displayFeed(token, null))!;
    await sendTestGreeting(orgId, eventId, "Kiss Anna");
    const feed = (await displayFeed(token, opened.cursor))!;
    expect(feed.count).toBe(0);
    expect(feed.arrivals).toEqual([expect.objectContaining({ greeting: "Szia, Anna!", test: true })]);
    expect(await VoucherModel.countDocuments({})).toBe(0);
  });
});
