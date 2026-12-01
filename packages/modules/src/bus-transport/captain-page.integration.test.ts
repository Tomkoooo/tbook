import { MongoMemoryServer } from "mongodb-memory-server";
import { BookingModel, EventGroupModel, EventModel, FieldClaimModel, OrganizationModel, VoucherModel, dbConnect, dbDisconnectAll } from "@tbook/db";
import { createBookingWithCheckout } from "@tbook/services";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../index";
import { EmailDeliveryModel, EventEmailModel } from "../event-emails/model";
import { createEventEmail, setEventEmailTransporter } from "../event-emails/service";
import { lookupGuest } from "../guest-portal/service";
import { setModuleMailTransporter } from "../shared/mail";
import { captainRoutesForEmail, returnNoticeRecipients, returnTimeOptions, sendCaptainLink, sendReturnTimeNotice, setReturnNoticeScheduler, setReturnTime } from "./captain";
import { BusReturnInformModel, BusReturnModeModel, BusRouteModel } from "./model";
import {
  createRoute,
  findRouteByCaptainPageToken,
  findRouteByCaptainToken,
  legCounts,
  listPassengers,
  rotateCaptainDemoToken,
  setReturnMode,
  signCaptainLink,
  SIGNED_CAPTAIN_LINK_TTL_MS,
  updateRoute,
  upsertRoutesByCode,
} from "./service";

/**
 * The captain page's additions: the required return time (options, guest
 * view, the switched-off passenger notice), return mode per passenger,
 * the captain's e-mail and link e-mail, and the demo link.
 */

const sent: Array<{ to: string; subject: string; html: string }> = [];
const transporter = {
  sendMail: async (message: { to: string; subject: string; html: string }) => {
    sent.push(message);
    return {} as never;
  },
};
const customer = { name: "Teszt Elek", email: "teszt@example.com", phone: "+36301112233", note: "" };
const on = { enabled: true };
const ALL = { "free-registration": on, "bus-transport": on, "event-emails": on, "guest-portal": on };

describe("captain page: return time, return mode, captain link", () => {
  let mongod: MongoMemoryServer;
  let orgId: string;
  let groupId: string;
  let eventId: string;
  let busId: string;
  const scheduled: string[] = [];

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await dbConnect(mongod.getUri());
    process.env.EMAIL_HOST = "smtp.test.invalid";
    process.env.EMAIL_USER = "noreply@test.invalid";
    process.env.EMAIL_PASS = "x";
    setEventEmailTransporter(transporter as never);
    setModuleMailTransporter(transporter as never);
    setReturnNoticeScheduler((routeId) => scheduled.push(routeId));
  });
  afterAll(async () => {
    setEventEmailTransporter(undefined);
    setModuleMailTransporter(undefined);
    setReturnNoticeScheduler(undefined);
    await dbDisconnectAll();
    await mongod?.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [BookingModel, EventModel, EventGroupModel, OrganizationModel, VoucherModel, FieldClaimModel, BusRouteModel, BusReturnModeModel, BusReturnInformModel, EventEmailModel, EmailDeliveryModel].map((m) =>
        (m as unknown as { deleteMany: (q: object) => Promise<unknown> }).deleteMany({}),
      ),
    );
    sent.length = 0;
    scheduled.length = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const org = await OrganizationModel.create({ name: "ES", slug: "es", status: "active", modules: ALL });
    orgId = String(org._id);
    const group = await EventGroupModel.create({ name: "G", organizationId: org._id, status: "active", apiKeyHash: "h", apiKeyHint: "x", apiKeyCreatedAt: new Date() });
    groupId = String(group._id);
    const event = await EventModel.create({
      groupId,
      organizationId: orgId,
      name: "Ünnep",
      status: "active",
      startDate: new Date(Date.now() + 20 * 86_400_000),
      endDate: new Date(Date.now() + 20 * 86_400_000),
      ticketFeeHuf: 0,
      capacity: 100,
      vouchersEnabled: true,
      attendeeFieldSchemaMode: "replace",
      attendeeFieldSchema: [
        { key: "name", label: "Név", type: "text", required: true, sortOrder: 0 },
        { key: "employee_id", label: "Törzsszám", type: "text", required: true, unique: true, identifier: true, sortOrder: 1 },
        { key: "email", label: "E-mail", type: "email", required: false, sortOrder: 2 },
        { key: "bus", label: "Busz", type: "select", required: true, choicesSource: "bus-transport:routes", sortOrder: 3 },
      ],
      modules: { ...ALL, "event-emails": { enabled: true, config: { siteUrl: "https://unnep.example.hu" } } },
    });
    eventId = String(event._id);
    busId = String(
      (await createRoute(orgId, eventId, { code: "B01", city: "Szeged", capacity: 5, captainName: "Kapitány Kázmér", captainPhone: "+36 30 000 0000", captainEmail: "kapitany@example.com" }))._id,
    );
  });

  const register = (id: string) =>
    createBookingWithCheckout({ eventId, guests: 1, customer, attendees: [{ fields: { name: `Vendég ${id}`, employee_id: id, email: `${id}@example.com`, bus: busId } }] }, { groupId });
  const route = async () => (await BusRouteModel.findById(busId))!;

  it("reads the return time options from the module setting, else the default list", () => {
    expect(returnTimeOptions("")).toEqual(["23:00", "23:30", "00:00", "00:30", "01:00", "01:30", "02:00"]);
    expect(returnTimeOptions("22:30, 1:00; 23.15, 25:00, x")).toEqual(["22:30", "01:00", "23:15"]);
  });

  it("stores the captain's e-mail; an import without the column keeps it; a bad address is refused", async () => {
    expect((await route()).captainEmail).toBe("kapitany@example.com");
    await upsertRoutesByCode(orgId, eventId, [{ code: "B01", city: "Szeged", capacity: 6 }]);
    expect((await route()).captainEmail).toBe("kapitany@example.com");
    await expect(updateRoute(orgId, busId, { code: "B01", city: "Szeged", capacity: 6, captainEmail: "nem-email" })).rejects.toThrow(/valid e-mail/);
  });

  it("sets the return time (only a listed one; the captain can't clear it) and shows it to the guest", async () => {
    await register("1001");
    await expect(setReturnTime(await route(), "22:00", "captain:B01")).rejects.toThrow(/Ismeretlen időpont/);
    await expect(setReturnTime(await route(), null, "captain:B01")).rejects.toThrow(/Válaszd ki/);
    const saved = await setReturnTime(await route(), "00:30", "captain:B01");
    expect(saved).toMatchObject({ returnTime: "00:30", returnTimeSetBy: "captain:B01" });
    expect(scheduled).toEqual([busId]);
    expect((await lookupGuest(eventId, "1001", groupId)).bus).toMatchObject({ code: "B01", returnTime: "00:30" });
    await setReturnTime(await route(), null, "user:x", { allowClear: true });
    expect((await route()).returnTime).toBe("");
  });

  it("the return time e-mail is created switched off and sends nothing until switched on, then once per time", async () => {
    await register("1001");
    await register("1002");
    await setReturnTime(await route(), "01:00", "captain:B01");
    expect(await sendReturnTimeNotice(busId, { automatic: true })).toMatchObject({ state: "off", sent: 0 });
    const email = (await EventEmailModel.findOne({ eventId, trigger: "bus_return_time" }))!;
    expect(email.active).toBe(false);
    expect(sent).toHaveLength(0);
    await expect(sendReturnTimeNotice(busId, { organizationId: orgId })).rejects.toThrow(/switched off/);

    await EventEmailModel.updateOne({ _id: email._id }, { active: true });
    expect(await sendReturnTimeNotice(busId, { automatic: true })).toMatchObject({ state: "sent", total: 2, sent: 2 });
    expect(sent[0]!.subject).toContain("01:00");
    expect(sent[0]!.html).toContain("Kapitány Kázmér");
    expect(await returnNoticeRecipients(await route())).toHaveLength(0);
    // A new time: everyone is "not told" again.
    await setReturnTime(await route(), "01:30", "captain:B01");
    expect(await returnNoticeRecipients(await route())).toHaveLength(2);
  });

  it("marks return mode per passenger (cleared, not deleted); those going on their own don't count on the return leg", async () => {
    await register("1001");
    await register("1002");
    const [a] = await listPassengers(await route());
    await setReturnMode(await route(), a!.attendeeKey, "own", "captain:B01");
    let list = await listPassengers(await route());
    expect(list.find((p) => p.attendeeKey === a!.attendeeKey)!.returnMode).toBe("own");
    expect(legCounts(list, "return").booked).toBe(1);
    expect(legCounts(list, "outbound").booked).toBe(2);
    await setReturnMode(await route(), a!.attendeeKey, null, "captain:B01");
    list = await listPassengers(await route());
    expect(list.every((p) => p.returnMode === null)).toBe(true);
    expect(await BusReturnModeModel.countDocuments({ attendeeKey: a!.attendeeKey })).toBe(1);
    await expect(setReturnMode(await route(), "nobody", "bus", "captain:B01")).rejects.toThrow(/isn't booked/);
  });

  it("e-mails the captain a new link that opens their page; a demo link opens it as demo", async () => {
    await register("1001");
    const result = await sendCaptainLink(orgId, busId, { baseUrl: "https://tbook.example.hu/" });
    expect(result).toMatchObject({ code: "B01", to: "kapitany@example.com", sent: true });
    expect(sent).toHaveLength(1);
    const link = /https:\/\/tbook\.example\.hu\/captain\/([\w-]+)/.exec(sent[0]!.html);
    expect(link).toBeTruthy();
    expect(sent[0]!.subject).toContain("B01");
    expect(sent[0]!.html).toContain("Kedves Kázmér");
    expect(String((await findRouteByCaptainToken(link![1]!))?._id)).toBe(busId);
    expect(await findRouteByCaptainPageToken(link![1]!)).toMatchObject({ demo: false });
    expect((await EventEmailModel.findOne({ eventId, trigger: "bus_captain_link" }))!.active).toBe(true);

    const demo = await rotateCaptainDemoToken(orgId, busId);
    const found = await findRouteByCaptainPageToken(demo);
    expect(found?.demo).toBe(true);
    expect(String(found?.route._id)).toBe(busId);
    // The demo token is not a captain token.
    expect(await findRouteByCaptainToken(demo)).toBeNull();

    // A later send rotates only the captain token: the demo link keeps working.
    await sendCaptainLink(orgId, busId, { baseUrl: "https://tbook.example.hu/" });
    expect(await findRouteByCaptainPageToken(demo)).toMatchObject({ demo: true });
    expect(await findRouteByCaptainToken(link![1]!)).toBeNull();

    await BusRouteModel.updateOne({ _id: busId }, { captainEmail: "" });
    await expect(sendCaptainLink(orgId, busId, { baseUrl: "https://x" })).rejects.toThrow(/e-mail address first/);
  });

  it("gives the captain e-mail the first stop's city, address and departure", async () => {
    await BusRouteModel.updateOne(
      { _id: busId },
      {
        city: "Szombathely-Győr",
        stops: [
          { city: "Szombathely", pickupPoint: "9700 Szombathely, Rákóczi Ferenc utca 23", departureAt: new Date("2026-12-04T11:50:00Z") },
          { city: "Győr", pickupPoint: "9027 Győr, Puskás Tivadar utca 37.", departureAt: new Date("2026-12-04T13:30:00Z") },
        ],
      },
    );
    await createEventEmail(orgId, eventId, {
      name: "Kapitányi link",
      subject: "Link – {{bus.code}}",
      body: "<p>Szia {{firstName}}!</p><p>{{link}}|{{bus.city}}|{{bus.pickupPoint}}|{{bus.code}}|{{bus.departure}}</p>",
      trigger: "bus_captain_link",
      audience: "registered",
      active: true,
    });
    await sendCaptainLink(orgId, busId, { baseUrl: "https://tbook.example.hu" });
    expect(sent[0]!.html).toMatch(/captain\/[\w-]+\|Szombathely\|9700 Szombathely, Rákóczi Ferenc utca 23\|B01\|2026\. december 4\. 12:50/);
  });

  it("refuses to send captain links while the captain-link e-mail is switched off", async () => {
    await createEventEmail(orgId, eventId, { name: "Kapitányi link", subject: "x", body: "<p>{{link}}</p>", trigger: "bus_captain_link", audience: "registered", active: false });
    await expect(sendCaptainLink(orgId, busId, { baseUrl: "https://x" })).rejects.toThrow(/switched off/);
    expect(sent).toHaveLength(0);
    expect((await route()).captainTokenHash ?? null).toBeNull();
  });
  it("signed captain links open the bus until they expire, and break on tampering or a new captain", async () => {
    const now = Date.now();
    const token = signCaptainLink(await route(), { now })!;
    expect(token).toMatch(/^s\./);
    expect(String((await findRouteByCaptainPageToken(token, { now }))?.route._id)).toBe(busId);
    expect(await findRouteByCaptainPageToken(token, { now })).toMatchObject({ demo: false });
    // Expired.
    expect(await findRouteByCaptainPageToken(token, { now: now + SIGNED_CAPTAIN_LINK_TTL_MS + 1000 })).toBeNull();
    // Tampered signature, tampered expiry, another route id.
    const parts = token.split(".");
    expect(await findRouteByCaptainPageToken([...parts.slice(0, 3), `${parts[3]!.slice(0, -1)}${parts[3]!.endsWith("A") ? "B" : "A"}`].join("."), { now })).toBeNull();
    expect(await findRouteByCaptainPageToken([parts[0], parts[1], String(Number(parts[2]) + 3600), parts[3]].join("."), { now })).toBeNull();
    const other = await createRoute(orgId, eventId, { code: "B02", city: "Pécs", capacity: 5, captainEmail: "kapitany@example.com" });
    expect(await findRouteByCaptainPageToken([parts[0], String(other._id), parts[2], parts[3]].join("."), { now })).toBeNull();
    // The e-mailed link isn't touched (no rotation).
    expect((await route()).captainTokenHash ?? null).toBeNull();
    // A new captain e-mail invalidates the link.
    await BusRouteModel.updateOne({ _id: busId }, { captainEmail: "uj@example.com" });
    expect(await findRouteByCaptainPageToken(token, { now })).toBeNull();
    // No captain e-mail: no link.
    await BusRouteModel.updateOne({ _id: busId }, { captainEmail: "" });
    expect(signCaptainLink(await route())).toBeNull();
  });

  it("finds a guest's captain buses by e-mail and gives them signed links in the guest lookup", async () => {
    await createBookingWithCheckout(
      { eventId, guests: 1, customer, attendees: [{ fields: { name: "Kapitány Kázmér", employee_id: "2001", email: "Kapitany@Example.com", bus: busId } }] },
      { groupId },
    );
    await register("1001");
    expect((await captainRoutesForEmail(eventId, " KAPITANY@example.com ")).map((r) => r.code)).toEqual(["B01"]);
    expect(await captainRoutesForEmail(eventId, "")).toEqual([]);

    const captain = await lookupGuest(eventId, "2001", groupId, { captainBaseUrl: "https://tbook.example.hu/" });
    expect(captain.captainOf).toHaveLength(1);
    expect(captain.captainOf![0]).toMatchObject({ code: "B01", city: "Szeged" });
    const url = captain.captainOf![0]!.url;
    expect(url).toMatch(/^https:\/\/tbook\.example\.hu\/captain\/s\./);
    expect(String((await findRouteByCaptainPageToken(url.split("/captain/")[1]!))?.route._id)).toBe(busId);

    expect((await lookupGuest(eventId, "1001", groupId, { captainBaseUrl: "https://x" })).captainOf).toEqual([]);
    // Without a base URL (update, cancel…) the field is left out.
    expect((await lookupGuest(eventId, "2001", groupId)).captainOf).toBeUndefined();
    // A hidden bus gives no captain access.
    await BusRouteModel.updateOne({ _id: busId }, { active: false });
    expect((await lookupGuest(eventId, "2001", groupId, { captainBaseUrl: "https://x" })).captainOf).toEqual([]);
  });
});
