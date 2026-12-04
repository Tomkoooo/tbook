import { MongoMemoryServer } from "mongodb-memory-server";
import { OrganizationModel, dbConnect, dbDisconnectAll } from "@tbook/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendHelpRequest } from "./help-request-service";
import { getOrganizationSettings, parseNotifyEmails, saveHelpRequestSettings } from "./org-settings-service";

describe("help requests", () => {
  let mongod: MongoMemoryServer;
  let orgId: string;

  beforeAll(async () => {
    vi.stubEnv("EMAIL_HOST", "smtp.platform.test");
    vi.stubEnv("EMAIL_USER", "platform@test.hu");
    vi.stubEnv("EMAIL_PASS", "secret");
    mongod = await MongoMemoryServer.create();
    await dbConnect(mongod.getUri());
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await dbDisconnectAll();
    await mongod?.stop();
  });
  beforeEach(async () => {
    await OrganizationModel.deleteMany({});
    orgId = String((await OrganizationModel.create({ name: "Org", slug: "org", settings: { currency: "HUF" } }))._id);
  });

  it("parses, lower-cases and de-duplicates addresses; rejects a bad one", () => {
    expect(parseNotifyEmails("A@x.hu, b@y.hu;\nA@x.hu")).toEqual(["a@x.hu", "b@y.hu"]);
    expect(parseNotifyEmails("")).toEqual([]);
    expect(() => parseNotifyEmails("a@x.hu nope")).toThrow(/nope/);
  });

  it("saves several receivers and mails each one through the platform mailer", async () => {
    await saveHelpRequestSettings(orgId, { emails: "one@x.hu\ntwo@x.hu, three@x.hu" });
    expect((await getOrganizationSettings(orgId)).helpRequestEmails).toEqual(["one@x.hu", "two@x.hu", "three@x.hu"]);

    const sendMail = vi.fn().mockResolvedValue({});
    const sent = await sendHelpRequest(orgId, { eventName: "Ünnep", place: "Bejárat A", source: "check-in" }, { sendMail });
    expect(sent).toBe(3);
    expect(sendMail.mock.calls.map((c) => c![0].to).sort()).toEqual(["one@x.hu", "three@x.hu", "two@x.hu"]);
    expect(sendMail.mock.calls[0]![0].subject).toBe("Segítség kell: Bejárat A – Ünnep");
    // The org has no SMTP of its own: the platform mailer is used.
    expect(sendMail.mock.calls[0]![0].from).toContain("platform@test.hu");
  });

  it("escapes the typed place and needs a place and recipients", async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    await expect(sendHelpRequest(orgId, { eventName: "E", place: "x", source: "kiosk" }, { sendMail })).rejects.toThrow(/Nincs beállítva/);
    await saveHelpRequestSettings(orgId, { emails: "one@x.hu" });
    await expect(sendHelpRequest(orgId, { eventName: "E", place: "  ", source: "kiosk" }, { sendMail })).rejects.toThrow(/hol vagy/);
    await sendHelpRequest(orgId, { eventName: "E", place: "<b>2. terem</b>", source: "kiosk" }, { sendMail });
    expect(sendMail.mock.calls[0]![0].html).toContain("&lt;b&gt;2. terem&lt;/b&gt;");
  });

  it("reports a failure only when no mail could be sent", async () => {
    await saveHelpRequestSettings(orgId, { emails: "one@x.hu, two@x.hu" });
    const half = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({});
    expect(await sendHelpRequest(orgId, { eventName: "E", place: "A", source: "check-in" }, { sendMail: half })).toBe(1);
    const dead = vi.fn().mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(sendHelpRequest(orgId, { eventName: "E", place: "A", source: "check-in" }, { sendMail: dead })).rejects.toThrow(/nem sikerült/);
  });
});
