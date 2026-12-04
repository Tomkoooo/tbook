import { MongoMemoryServer } from "mongodb-memory-server";
import { Types } from "mongoose";
import sharp from "sharp";
import { BlobModel, EventModel, OrganizationModel, VoucherModel, dbConnect, dbDisconnectAll, voucherRepository } from "@tbook/db";
import { collectReferencedBlobs, parseMediaRef, scanVoucher } from "@tbook/services";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import "../index";
import { CheckinDisplayModel } from "./model";
import { CHECKIN_DISPLAY, displayBackground, displayFeed, eventDisplayBackground, getDisplay, issueDisplayToken, sendTestGreeting, setDisplayBackground } from "./service";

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
    await Promise.all([EventModel, OrganizationModel, VoucherModel, CheckinDisplayModel, BlobModel].map((m) => (m as unknown as { deleteMany: (q: object) => Promise<unknown> }).deleteMany({})));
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
    expect(next.arrivals).toEqual([{ id: String(anna._id), key: String(anna._id), greeting: "Szia, Mónika!", name: "Horváthné Kostyó Mónika", sub: "MVM Démász", at: expect.any(String) }]);

    // Nothing private on the wire: no registration number, e-mail or raw answers.
    const wire = JSON.stringify(next);
    expect(wire).not.toContain("REG-");
    expect(wire).not.toContain("@example.com");
    // The full name is on the wire only for the name cloud, which shows it; with the cloud off only the greeting text is.
    await EventModel.updateOne({ _id: eventId }, { $set: { [`modules.${CHECKIN_DISPLAY}.config.nameCloud`]: "no" } });
    const cloudOff = JSON.stringify(await displayFeed(token, opened.cursor));
    expect(cloudOff).not.toContain("Horváthné");
    expect(cloudOff).toContain("Szia, Mónika!");
    await EventModel.updateOne({ _id: eventId }, { $unset: { [`modules.${CHECKIN_DISPLAY}.config.nameCloud`]: 1 } });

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
    const page1 = (await displayFeed(token, opened.cursor, { now: new Date(base + 1000) }))!;
    expect(page1.arrivals).toHaveLength(10);
    expect(page1.arrivals[0]!.greeting).toBe("Szia, 00!");
    const page2 = (await displayFeed(token, page1.cursor, { now: new Date(base + 1000) }))!;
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

  describe("entrances (gates)", () => {
    async function gateEvent(extra: Record<string, unknown> = {}) {
      const id = await makeEvent({ [CHECKIN_DISPLAY]: { enabled: true, config: { greeting: "{{name}}", gates: "A, B", ...extra } } });
      return { id, token: tokenOf(await issueDisplayToken(orgId, id, null)) };
    }

    it("records the entrance on check-in and clears it on undo", async () => {
      const { id } = await gateEvent();
      const guest = await voucher(id, "Kovács Anna");
      const checkedIn = await voucherRepository.checkIn(String(guest._id), "door", "A");
      expect(checkedIn?.checkedInGate).toBe("A");
      const reverted = await voucherRepository.revertCheckIn(String(guest._id));
      expect(reverted?.checkedInGate).toBeNull();
    });

    it("an entrance's screen greets its own arrivals and those without an entrance; the counter counts every entrance by default", async () => {
      const { id, token } = await gateEvent();
      const opened = (await displayFeed(token, null, { gate: "a" }))!;
      expect(opened.gate).toBe("A");
      const atA = await voucher(id, "Kovács Anna");
      const atB = await voucher(id, "Tóth Béla");
      const noGate = await voucher(id, "Nagy Cecília");
      await voucherRepository.checkIn(String(atA._id), null, "A");
      await voucherRepository.checkIn(String(atB._id), null, "B");
      await voucherRepository.checkIn(String(noGate._id), null, null);

      const a = (await displayFeed(token, opened.cursor, { gate: "A" }))!;
      expect(a.arrivals.map((arrival) => arrival.name).sort()).toEqual(["Kovács Anna", "Nagy Cecília"]);
      expect(a.count).toBe(3);
      const b = (await displayFeed(token, opened.cursor, { gate: "B" }))!;
      expect(b.arrivals.map((arrival) => arrival.name).sort()).toEqual(["Nagy Cecília", "Tóth Béla"]);
      // No gate, or one the event doesn't have: every entrance (the T-6 screen).
      const all = (await displayFeed(token, opened.cursor))!;
      expect(all.gate).toBeNull();
      expect(all.arrivals).toHaveLength(3);
      expect((await displayFeed(token, opened.cursor, { gate: "Z" }))!.arrivals).toHaveLength(3);
    });

    it("greets a test ticket's rehearsal scans (Teszt) at its entrance, every scan again, without counting it or keeping it in the cloud", async () => {
      const { id, token } = await gateEvent();
      // Checked in a minute ago, so it is out of the feed's look-back and only in the count and cloud.
      await voucher(id, "Kovács Anna", { status: "checked_in", checkedInAt: new Date(Date.now() - 60_000), checkedInGate: "A" });
      const probe = await voucher(id, "Próba Vendég", { isTest: true });
      const opened = (await displayFeed(token, null, { gate: "A", cloud: true }))!;
      expect(opened.count).toBe(1);

      const first = await scanVoucher(probe.token, { eventId: id, gate: "a" });
      expect(first.result).toBe("test");
      const a = (await displayFeed(token, opened.cursor, { gate: "A", cloud: true }))!;
      expect(a.arrivals).toEqual([expect.objectContaining({ greeting: "Próba Vendég", name: "Próba Vendég", test: true })]);
      expect(a.count).toBe(1);
      expect(a.cloud?.map((entry) => entry.name)).toEqual(["Kovács Anna"]);
      // Another entrance's screen doesn't see it; one with every entrance does.
      expect((await displayFeed(token, opened.cursor, { gate: "B" }))!.arrivals).toEqual([]);
      expect((await displayFeed(token, opened.cursor))!.arrivals).toHaveLength(1);

      // Scanned again: a new arrival (new id), still not counted.
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect((await scanVoucher(probe.token, { eventId: id, gate: "A" })).result).toBe("test");
      const again = (await displayFeed(token, opened.cursor, { gate: "A" }))!;
      expect(again.arrivals).toHaveLength(1);
      expect(again.arrivals[0]!.id).not.toBe(a.arrivals[0]!.id);
      // …but it is the same guest (key), which the screen greets once within a minute.
      expect(again.arrivals[0]!.key).toBe(String(probe._id));
      expect(a.arrivals[0]!.key).toBe(String(probe._id));
      expect(again.count).toBe(1);

      // Scanned without an entrance: every screen greets it.
      await scanVoucher(probe.token, { eventId: id });
      expect((await displayFeed(token, opened.cursor, { gate: "B" }))!.arrivals).toEqual([expect.objectContaining({ test: true })]);
    });

    it("counts only its own entrance when asked to", async () => {
      const { id, token } = await gateEvent({ counterScope: "gate" });
      const atA = await voucher(id, "Kovács Anna");
      const atB = await voucher(id, "Tóth Béla");
      await voucherRepository.checkIn(String(atA._id), null, "A");
      await voucherRepository.checkIn(String(atB._id), null, "B");
      expect((await displayFeed(token, null, { gate: "A" }))!.count).toBe(1);
      expect((await displayFeed(token, null))!.count).toBe(2);
    });

    it("fills the name cloud with the names already in at this entrance (names only), oldest first", async () => {
      const { id, token } = await gateEvent();
      const base = Date.now() - 60_000;
      const first = await voucher(id, "Kovács  Anna");
      const second = await voucher(id, "Tóth Béla");
      const other = await voucher(id, "Nagy Cecília");
      await voucher(id, "Még Nem Jött");
      await VoucherModel.updateOne({ _id: first._id }, { $set: { status: "checked_in", checkedInAt: new Date(base), checkedInGate: "A" } });
      await VoucherModel.updateOne({ _id: second._id }, { $set: { status: "checked_in", checkedInAt: new Date(base + 1000) } });
      await VoucherModel.updateOne({ _id: other._id }, { $set: { status: "checked_in", checkedInAt: new Date(base + 2000), checkedInGate: "B" } });

      expect((await displayFeed(token, null, { gate: "A" }))!.cloud).toBeUndefined();
      const feed = (await displayFeed(token, null, { gate: "A", cloud: true }))!;
      expect(feed.cloud).toEqual([
        { id: String(first._id), name: "Kovács Anna" },
        { id: String(second._id), name: "Tóth Béla" },
      ]);
      expect(JSON.stringify(feed)).not.toMatch(/REG-|@example\.com|Démász/);
      expect((await displayFeed(token, null, { cloud: true }))!.cloud).toHaveLength(3);

      await EventModel.updateOne({ _id: id }, { $set: { [`modules.${CHECKIN_DISPLAY}.config.nameCloud`]: "no" } });
      expect((await displayFeed(token, null, { cloud: true }))!.cloud).toBeUndefined();
    });
  });

  it("stores an uploaded background as WebP in the module config, serves it by token, keeps it from the sweep, and removes it", async () => {
    const token = tokenOf(await issueDisplayToken(orgId, eventId, null));
    const png = await sharp({ create: { width: 4000, height: 2250, channels: 3, background: { r: 240, g: 160, b: 80 } } }).png().toBuffer();
    const ref = await setDisplayBackground(orgId, eventId, png, "u1");
    expect(ref).toMatch(/^\/media\/[a-f0-9]{64}\.webp$/);

    const event = await EventModel.findById(eventId).lean();
    const state = (event!.modules as Record<string, { enabled: boolean; config: Record<string, string> }>)[CHECKIN_DISPLAY]!;
    expect(state.enabled).toBe(true);
    expect(state.config).toMatchObject({ greeting: "Szia, {{firstName}}!", backgroundImage: ref });
    expect((await getDisplay(token))!.config.backgroundImage).toBe(ref);

    const served = (await displayBackground(token))!;
    expect(served.contentType).toBe("image/webp");
    const meta = await sharp(served.data).metadata();
    expect([meta.width, meta.height]).toEqual([3840, 2160]);
    expect(await eventDisplayBackground(orgId, eventId)).not.toBeNull();
    await expect(eventDisplayBackground(new Types.ObjectId().toString(), eventId)).rejects.toThrow(/not found/i);
    expect((await collectReferencedBlobs()).has(parseMediaRef(ref)!)).toBe(true);

    await expect(setDisplayBackground(orgId, eventId, Buffer.from("not a picture"), null)).rejects.toThrow(/picture/i);

    await setDisplayBackground(orgId, eventId, null, "u1");
    expect((await getDisplay(token))!.config.backgroundImage).toBe("");
    expect(await displayBackground(token)).toBeNull();
    expect((await collectReferencedBlobs()).has(parseMediaRef(ref)!)).toBe(false);
  });

  it("pins the module on when the event inherited it", async () => {
    const inherited = await makeEvent({});
    await OrganizationModel.updateOne({ _id: orgId }, { $set: { [`modules.${CHECKIN_DISPLAY}.enabled`]: true } });
    const png = await sharp({ create: { width: 32, height: 18, channels: 3, background: "#ffffff" } }).png().toBuffer();
    // Not on for the event (the module isn't on by default): nothing to keep on.
    await setDisplayBackground(orgId, inherited, png, null);
    const state = ((await EventModel.findById(inherited).lean())!.modules as Record<string, { enabled: boolean }>)[CHECKIN_DISPLAY]!;
    expect(state.enabled).toBe(false);
  });
});
