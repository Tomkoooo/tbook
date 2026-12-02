import { MongoMemoryServer } from "mongodb-memory-server";
import { BookingModel, EventGroupModel, EventModel, FieldClaimModel, OrganizationModel, VoucherModel, dbConnect, dbDisconnectAll } from "@tbook/db";
import type { AttendeeFieldDef } from "@tbook/schemas";
import { createBookingWithCheckout, resolveConditionChoices, resolveModules } from "@tbook/services";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../index";
import { EmailDeliveryModel, EventEmailModel } from "../event-emails/model";
import { createEventEmail, startEventEmailSend, updateEventEmail } from "../event-emails/service";
import { BusRouteModel, BusWaitlistEntryModel } from "./model";
import { createRoute } from "./service";

/**
 * "Everyone now, the Szeged bus later": a manual email with an "is none of
 * <Szeged>" condition (picked from the bus options), then the same email
 * without the condition reaches only the Szeged guests.
 */

const customer = { name: "Teszt Elek", email: "teszt@example.com", phone: "+36301112233", note: "" };
const on = { enabled: true };
const ALL = { "free-registration": on, "bus-transport": on, "event-emails": on };

describe("email conditions on the bus question", () => {
  let mongod: MongoMemoryServer;
  let orgId: string;
  let groupId: string;
  let eventId: string;
  let szeged: string;
  let gyor: string;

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

  beforeEach(async () => {
    await Promise.all(
      [BookingModel, EventModel, EventGroupModel, OrganizationModel, VoucherModel, FieldClaimModel, BusRouteModel, BusWaitlistEntryModel, EventEmailModel, EmailDeliveryModel].map((m) =>
        (m as unknown as { deleteMany: (q: object) => Promise<unknown> }).deleteMany({}),
      ),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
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
      attendeeFieldSchemaMode: "replace",
      attendeeFieldSchema: [
        { key: "name", label: "Név", type: "text", required: true, sortOrder: 0 },
        { key: "email", label: "E-mail", type: "email", required: true, sortOrder: 1 },
        { key: "bus", label: "Busz", type: "select", required: false, choicesSource: "bus-transport:routes", sortOrder: 2 },
      ],
      modules: ALL,
    });
    eventId = String(event._id);
    szeged = String(
      (
        await createRoute(orgId, eventId, {
          code: "B03",
          city: "Szeged",
          capacity: 10,
          sortOrder: 1,
          stops: [
            { city: "Szeged", pickupPoint: "Mars tér", departureAt: null },
            { city: "Kistelek", pickupPoint: "Fő utca", departureAt: null },
          ],
        })
      )._id,
    );
    gyor = String((await createRoute(orgId, eventId, { code: "B07", city: "Győr", pickupPoint: "Szent István út", capacity: 10, sortOrder: 2 }))._id);
  });

  const register = (id: string, bus: string) =>
    createBookingWithCheckout({ eventId, guests: 1, customer, attendees: [{ fields: { name: `Vendég ${id}`, email: `${id}@example.com`, bus } }] }, { groupId });

  it("sends to everyone but the Szeged bus, then only to the Szeged guests", async () => {
    await register("szeged0", `${szeged}~0`);
    await register("kistelek", `${szeged}~1`);
    await register("gyor", gyor);
    await register("nobus", "");

    // The bus question's options: one pick for the whole Szeged bus (both stops).
    const event = (await EventModel.findById(eventId))!;
    const modules = await resolveModules({ organizationId: orgId, event });
    const options = await resolveConditionChoices(event.attendeeFieldSchema as AttendeeFieldDef[], { event, organizationId: orgId, groupId, modules });
    const whole = options.bus!.find((option) => option.label.startsWith("Szeged (B03)"))!;
    expect(whole.values).toEqual([szeged, `${szeged}~0`, `${szeged}~1`]);
    expect(options.name).toBeUndefined();

    const base = { name: "Infó", subject: "Infó", body: "<p>Szia {{firstName}}!</p>", trigger: "manual" as const, audience: "registered" as const };
    const email = await createEventEmail(orgId, eventId, {
      ...base,
      conditions: { logic: "and", rules: [{ id: "c1", fieldKey: "bus", op: "not_in", value: whole.values.join(", "), message: "" }] },
    });
    const emailId = String(email._id);

    const first: string[] = [];
    await startEventEmailSend(orgId, emailId, null, { wait: true, transporter: { sendMail: async (m: { to: string }) => void first.push(m.to) } as never, sleep: async () => {} });
    expect(first.sort()).toEqual(["gyor@example.com", "nobus@example.com"]);

    // Later: the condition removed, Send again (not "resend to everyone").
    await updateEventEmail(orgId, emailId, { ...base, conditions: null });
    const second: string[] = [];
    await startEventEmailSend(orgId, emailId, null, { wait: true, transporter: { sendMail: async (m: { to: string }) => void second.push(m.to) } as never, sleep: async () => {} });
    expect(second.sort()).toEqual(["kistelek@example.com", "szeged0@example.com"]);
    expect((await EventEmailModel.findById(emailId).lean().exec())!.sendState).toMatchObject({ status: "done", sent: 2, skipped: 2 });
  });
});
