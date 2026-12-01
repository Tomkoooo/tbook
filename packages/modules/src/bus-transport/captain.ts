import { Types } from "mongoose";
import { ActionError } from "@tbook/actions";
import { eventRepository } from "@tbook/db";
import { resolveModules, type MailTransporter } from "@tbook/services";
import type { EventAttendee } from "../shared/attendees";
import { EventEmailModel, type IEventEmail } from "../event-emails/model";
import { createEventEmail, sendSystemEmailToAttendee, sendSystemEmailToContact, systemEmailPlan } from "../event-emails/service";
import { plainTextToTemplateHtml } from "../event-emails/system";
import { BusCaptainInformModel, BusReturnInformModel, BusRouteModel, type IBusRoute } from "./model";
import { busForAttendee, effectiveStop, formatDeparture, getRouteForOrg, listRoutes, rotateCaptainToken, routeAttendees, routeStops, signCaptainLink, type RouteAttendee } from "./service";

/**
 * The bus captain's details for passengers. A captain is often named only
 * after guests booked their bus, so:
 *  - {{bus.captainInfo}} renders the name and phone when the bus has a
 *    captain, else a "we'll tell you later" sentence;
 *  - each attendee who received an email with the captain's details (a
 *    confirmation using {{bus.captainName}} / {{bus.captainInfo}}, or the
 *    "bus_captain_notice" email) is recorded as informed for that bus and
 *    captain (BusCaptainInformModel);
 *  - the Buses page sends the "bus_captain_notice" email to the passengers
 *    of one bus who aren't informed about its current captain yet. A new
 *    captain makes everyone on the bus "not informed" again.
 */

export const CAPTAIN_INFO_LATER = "A járatod buszkapitányának személyéről és elérhetőségéről később, külön e-mailben értesítünk.";

export const BUS_CAPTAIN_NOTICE_DEFAULTS = {
  subject: "Buszkapitányod elérhetősége – {{eventName}}",
  message:
    "Kedves {{firstName}}!\n\nMegvan a buszjáratod ({{bus.code}}) kapitánya. Az utazással kapcsolatos kérdéseiddel őt keresheted.\n\n{{bus.captainInfo}}\n\nFelszállás: {{bus.city}}, {{bus.pickupPoint}} – indulás: {{bus.departure}}\nVisszaút: {{bus.returnInfo}}\n\nTovábbi információ: {{siteUrl}}\n\nÜdvözlettel:\nA szervezők",
};

/** A bus has a captain once both name and phone are set. */
export function hasCaptain(route: Pick<IBusRoute, "captainName" | "captainPhone">): boolean {
  return Boolean(route.captainName?.trim() && route.captainPhone?.trim());
}

/** Identifies the captain the details were sent about: a new name or phone = a new captain. */
export function captainKey(route: Pick<IBusRoute, "captainName" | "captainPhone">): string {
  return `${route.captainName.trim()}|${route.captainPhone.replace(/\s+/g, "")}`;
}

/**
 * {{bus.captainInfo}}: two lines (the email renders the line break as
 * <br>), or the "later" sentence while the bus has no captain.
 */
export function captainInfo(route: Pick<IBusRoute, "captainName" | "captainPhone"> | null): string {
  if (!route || !hasCaptain(route)) return CAPTAIN_INFO_LATER;
  return `Buszkapitány neve: ${route.captainName.trim()}\nBuszkapitány telefonszáma: ${route.captainPhone.trim()}`;
}

const CAPTAIN_PLACEHOLDER = /\{\{\s*bus\.(captainName|captainInfo)\s*\}\}/;

/** True when an email's text gives the captain's details. */
export function usesCaptainPlaceholders(body: string | null | undefined): boolean {
  return CAPTAIN_PLACEHOLDER.test(body ?? "");
}

export async function markCaptainInformed(
  route: IBusRoute,
  row: Pick<EventAttendee, "attendeeKey" | "booking">,
  via: string,
): Promise<void> {
  if (!hasCaptain(route)) return;
  await BusCaptainInformModel.updateOne(
    { eventId: route.eventId, attendeeKey: row.attendeeKey },
    {
      $set: {
        routeId: route._id,
        bookingId: new Types.ObjectId(String(row.booking._id)),
        captainKey: captainKey(route),
        test: Boolean(row.booking.isTest),
        via,
        informedAt: new Date(),
      },
    },
    { upsert: true },
  ).exec();
}

/**
 * After an event email reached an attendee: if its text carries the
 * captain's details and their bus has a captain, they are informed.
 */
export async function captainDetailsDelivered(email: Pick<IEventEmail, "body" | "trigger">, row: EventAttendee): Promise<void> {
  if (!usesCaptainPlaceholders(email.body)) return;
  const bus = await busForAttendee(row.booking, row.index);
  if (bus) await markCaptainInformed(bus.route, row, `email:${email.trigger}`);
}

/**
 * The passengers of a bus who haven't had its current captain's details:
 * active (confirmed/paid) registrations, live ones by default, `test: true`
 * for the test line. Empty while the bus has no captain.
 */
export async function captainNoticeRecipients(route: IBusRoute, opts: { test?: boolean } = {}): Promise<RouteAttendee[]> {
  if (!hasCaptain(route)) return [];
  const rows = await routeAttendees(route, { test: Boolean(opts.test) });
  if (rows.length === 0) return [];
  const informed = new Set(
    (
      await BusCaptainInformModel.find({ eventId: route.eventId, routeId: route._id, captainKey: captainKey(route), attendeeKey: { $in: rows.map((row) => row.attendeeKey) } }, { attendeeKey: 1 })
        .lean()
        .exec()
    ).map((doc) => doc.attendeeKey),
  );
  return rows.filter((row) => !informed.has(row.attendeeKey));
}

export interface CaptainNoticeResult {
  total: number;
  sent: number;
  failed: number;
  /** The event's "bus_captain_notice" email was created from the built-in text for this send. */
  createdTemplate: boolean;
}

/**
 * Sends the "bus_captain_notice" email to the bus's passengers who aren't
 * informed about its current captain, and marks each delivered one
 * informed. Without an event template of the trigger, one is created from
 * the built-in text first (so it is logged and editable like the others);
 * a template switched off refuses the send.
 */
export async function sendCaptainNotice(
  organizationId: string,
  routeId: string,
  opts: { test?: boolean; transporter?: MailTransporter } = {},
): Promise<CaptainNoticeResult> {
  const route = await getRouteForOrg(organizationId, routeId);
  if (!hasCaptain(route)) throw ActionError.validation("Set the captain's name and phone for this bus first.");
  const event = await eventRepository.findById(String(route.eventId));
  if (!event) throw ActionError.notFound("Event not found");
  let createdTemplate = false;
  if (!(await EventEmailModel.exists({ eventId: event._id, trigger: "bus_captain_notice" }))) {
    await createEventEmail(organizationId, String(event._id), {
      name: "Buszkapitány elérhetősége",
      subject: BUS_CAPTAIN_NOTICE_DEFAULTS.subject,
      body: plainTextToTemplateHtml(BUS_CAPTAIN_NOTICE_DEFAULTS.message),
      trigger: "bus_captain_notice",
      audience: "registered",
      active: true,
    });
    createdTemplate = true;
  }
  const plan = await systemEmailPlan(event, "bus_captain_notice");
  if (plan.state === "off") throw ActionError.validation("The “Bus captain notice” email is switched off for this event (Emails page). Switch it on to send.");
  if (plan.state !== "on") throw ActionError.validation("Switch on Event emails for this event to send the captain notice.");
  const recipients = await captainNoticeRecipients(route, { test: opts.test });
  const result: CaptainNoticeResult = { total: recipients.length, sent: 0, failed: 0, createdTemplate };
  for (const row of recipients) {
    const ok = await sendSystemEmailToAttendee(plan, row, { transporter: opts.transporter }).catch((error) => {
      console.error("[tbook] captain notice failed", String(route._id), row.attendeeKey, error);
      return false;
    });
    if (ok) {
      await markCaptainInformed(route, row, "bus_captain_notice");
      result.sent += 1;
    } else {
      result.failed += 1;
    }
  }
  return result;
}

// ---- Return time, captain link e-mail ------------------------------------------------

export const DEFAULT_RETURN_TIME_OPTIONS = ["23:00", "23:30", "00:00", "00:30", "01:00", "01:30", "02:00"];

/** The return times a captain may pick: module setting `returnTimeOptions` ("23:00, 23:30, …"), else the default list. */
export function returnTimeOptions(raw: string | undefined | null): string[] {
  const parsed = String(raw ?? "")
    .split(/[,;\s]+/)
    .map((value) => /^(\d{1,2})[:.](\d{2})$/.exec(value.trim()))
    .filter((match): match is RegExpExecArray => Boolean(match) && Number(match![1]) < 24 && Number(match![2]) < 60)
    .map((match) => `${match[1]!.padStart(2, "0")}:${match[2]}`);
  return parsed.length > 0 ? [...new Set(parsed)] : DEFAULT_RETURN_TIME_OPTIONS;
}

export async function returnTimeOptionsForEvent(eventId: string): Promise<string[]> {
  const modules = await resolveModules({ eventId });
  return returnTimeOptions(modules.config<{ returnTimeOptions?: string }>("bus-transport").returnTimeOptions);
}

/**
 * Sets the bus's return departure ("HH:MM", one of the event's options).
 * Only an organizer (`allowClear`) may clear it. Returns the saved route.
 */
export async function setReturnTime(route: IBusRoute, value: string | null, setBy: string, opts: { allowClear?: boolean } = {}): Promise<IBusRoute> {
  const time = (value ?? "").trim();
  if (!time) {
    if (!opts.allowClear) throw ActionError.validation("Válaszd ki a visszaindulás idejét.");
  } else {
    const options = await returnTimeOptionsForEvent(String(route.eventId));
    if (!options.includes(time)) throw ActionError.validation(`Ismeretlen időpont. Választható: ${options.join(", ")}.`);
  }
  const updated = await BusRouteModel.findByIdAndUpdate(
    route._id,
    { $set: { returnTime: time, returnTimeSetAt: new Date(), returnTimeSetBy: setBy } },
    { returnDocument: "after" },
  ).exec();
  if (!updated) throw ActionError.notFound("Bus not found");
  if (time) scheduleReturnTimeNotice(String(updated._id));
  return updated;
}

/** "Visszaindulás: 00:30" text for guests, or "" while the captain hasn't chosen yet. */
export function returnTimeText(route: Pick<IBusRoute, "returnTime">): string {
  return route.returnTime ? route.returnTime : "";
}

export const BUS_CAPTAIN_LINK_DEFAULTS = {
  subject: "Buszkapitányi felület – {{bus.code}} – {{eventName}}",
  message:
    "Kedves {{firstName}}!\n\nKöszönjük, hogy vállaltad a(z) {{bus.code}} ({{bus.routeName}}) busz kapitányi feladatát. Az alábbi linken éred el a buszod utaslistáját ({{passengerCount}} fő). Bejelentkezés nem kell; kérjük, a linket ne add tovább.\n\n{{link}}\n\nTeendőid a felületen:\n1. Felszálláskor pipáld be, ki van a buszon: „Odaút” fül, „Felszállt” / „Nem szállt fel”. Hazafelé ugyanígy a „Visszaút” fülön.\n2. A Budapestre tartó úton válaszd ki, mikor induljon vissza a busz ({{returnTimeOptions}}). Ezt mindenképp jelöld; később is módosítható.\n3. Jelöld, ki jön vissza busszal és ki utazik haza egyénileg („Vissza: busszal / egyénileg”).\n\nA jelölések azonnal mentődnek, a lista magától frissül.\n\nÜdvözlettel:\nA szervezők",
};

export const BUS_RETURN_TIME_DEFAULTS = {
  subject: "Visszaindulás ideje: {{bus.returnTime}} – {{eventName}}",
  message:
    "Kedves {{firstName}}!\n\nA buszjáratod ({{bus.code}}) buszkapitánya jelezte a visszaindulás idejét: {{bus.returnTime}}.\n\nKérjük, addigra érj vissza a buszhoz. Ha egyénileg utazol haza, jelezd a buszkapitánynak.\n\n{{bus.captainInfo}}\n\nÜdvözlettel:\nA szervezők",
};

export interface CaptainLinkResult {
  routeId: string;
  code: string;
  to: string;
  sent: boolean;
  error?: string;
}

/**
 * E-mails the captain a fresh link ("bus_captain_link" system e-mail, to
 * the route's captainEmail). The token is stored hashed and shown only
 * once, so the send creates a new one: an earlier link stops working.
 * Without an event template of the trigger, one is created from the
 * built-in text first; a template switched off refuses the send.
 */
export async function sendCaptainLink(
  organizationId: string,
  routeId: string,
  opts: { baseUrl: string; transporter?: MailTransporter },
): Promise<CaptainLinkResult> {
  const route = await getRouteForOrg(organizationId, routeId);
  const to = route.captainEmail?.trim() ?? "";
  if (!to) throw ActionError.validation(`Bus ${route.code}: set the captain's e-mail address first.`);
  const event = await eventRepository.findById(String(route.eventId));
  if (!event) throw ActionError.notFound("Event not found");
  const plan = await captainLinkPlan(organizationId, event);
  const token = await rotateCaptainToken(organizationId, routeId);
  const link = `${opts.baseUrl.replace(/\/+$/, "")}/captain/${token}`;
  // The bus's first stop (where it starts): city, address and time for the captain's e-mail.
  const first = effectiveStop(route, routeStops(route).length > 0 ? 0 : null);
  const passengers = await routeAttendees(route);
  const options = await returnTimeOptionsForEvent(String(route.eventId));
  const ok = await sendSystemEmailToContact(
    plan,
    { key: `captain:${String(route._id)}`, to, name: route.captainName || to, email: to },
    {
      transporter: opts.transporter,
      extra: {
        link,
        "bus.code": route.code,
        "bus.routeName": route.city,
        "bus.city": first.city,
        "bus.pickupPoint": first.pickupPoint,
        "bus.departure": formatDeparture(first.departureAt ?? route.departureAt),
        passengerCount: String(passengers.length),
        returnTimeOptions: options.join(", "),
      },
    },
  ).catch((error) => {
    console.error("[tbook] captain link e-mail failed", String(route._id), error);
    return false;
  });
  return { routeId: String(route._id), code: route.code, to, sent: ok, ...(ok ? {} : { error: "The e-mail couldn't be sent (see the e-mail's delivery log); the new link is active, send again." }) };
}

async function captainLinkPlan(organizationId: string, event: NonNullable<Awaited<ReturnType<typeof eventRepository.findById>>>) {
  if (!(await EventEmailModel.exists({ eventId: event._id, trigger: "bus_captain_link" }))) {
    await createEventEmail(organizationId, String(event._id), {
      name: "Buszkapitányi link",
      subject: BUS_CAPTAIN_LINK_DEFAULTS.subject,
      body: plainTextToTemplateHtml(BUS_CAPTAIN_LINK_DEFAULTS.message),
      trigger: "bus_captain_link",
      audience: "registered",
      active: true,
    });
  }
  const plan = await systemEmailPlan(event, "bus_captain_link");
  if (plan.state === "off") throw ActionError.validation("The “Bus: captain's link” email is switched off for this event (Emails page). Switch it on to send.");
  if (plan.state !== "on") throw ActionError.validation("Switch on Event emails for this event to send captain links.");
  return plan;
}

// ---- Captain access from the guest's own page ------------------------------------------

/** The event's active buses whose captain e-mail is this address (case-insensitive). */
export async function captainRoutesForEmail(eventId: string, email: string): Promise<IBusRoute[]> {
  const wanted = email.trim().toLowerCase();
  if (!wanted) return [];
  return (await listRoutes(eventId)).filter((route) => route.active && route.captainEmail?.trim().toLowerCase() === wanted);
}

export interface CaptainAccess {
  routeId: string;
  code: string;
  city: string;
  /** "/captain/<signed token>", valid for SIGNED_CAPTAIN_LINK_TTL_MS. */
  path: string;
}

/** Signed captain page links for the buses this e-mail captains (none without a signing secret). */
export async function captainAccessForEmail(eventId: string, email: string): Promise<CaptainAccess[]> {
  const out: CaptainAccess[] = [];
  for (const route of await captainRoutesForEmail(eventId, email)) {
    const token = signCaptainLink(route);
    if (token) out.push({ routeId: String(route._id), code: route.code, city: route.city, path: `/captain/${token}` });
  }
  return out;
}

// ---- Return time notice to passengers -------------------------------------------------

/** A change waits this long, so a captain correcting the time sends one e-mail. */
export const RETURN_NOTICE_DELAY_MS = 3 * 60_000;
const pendingNotices = new Map<string, ReturnType<typeof setTimeout>>();

/** Test seam: run scheduled notices right away (or turn scheduling off with null). */
let noticeScheduler: ((routeId: string) => void) | null | undefined;
export function setReturnNoticeScheduler(fn: ((routeId: string) => void) | null | undefined): void {
  noticeScheduler = fn;
}

function scheduleReturnTimeNotice(routeId: string): void {
  if (noticeScheduler !== undefined) {
    noticeScheduler?.(routeId);
    return;
  }
  clearTimeout(pendingNotices.get(routeId));
  const timer = setTimeout(() => {
    pendingNotices.delete(routeId);
    void sendReturnTimeNotice(routeId, { automatic: true }).catch((error) => console.error("[tbook] return time notice failed", routeId, error));
  }, RETURN_NOTICE_DELAY_MS);
  timer.unref?.();
  pendingNotices.set(routeId, timer);
}

/** Passengers of the bus not yet e-mailed its current return time (live ones; `test: true` for the test line). */
export async function returnNoticeRecipients(route: IBusRoute, opts: { test?: boolean } = {}): Promise<RouteAttendee[]> {
  if (!route.returnTime) return [];
  const rows = await routeAttendees(route, { test: Boolean(opts.test) });
  if (rows.length === 0) return [];
  const told = new Set(
    (
      await BusReturnInformModel.find({ eventId: route.eventId, routeId: route._id, returnTime: route.returnTime, attendeeKey: { $in: rows.map((row) => row.attendeeKey) } }, { attendeeKey: 1 })
        .lean()
        .exec()
    ).map((doc) => doc.attendeeKey),
  );
  return rows.filter((row) => !told.has(row.attendeeKey));
}

export interface ReturnNoticeResult {
  total: number;
  sent: number;
  failed: number;
  /** "off": the e-mail is switched off (or was just created switched off); nothing sent. */
  state: "sent" | "off";
}

/**
 * E-mails the bus's return time ("bus_return_time") to the passengers not
 * told this time yet. The template is created **switched off** the first
 * time; while it is off nothing goes out (an automatic send just stops; an
 * organizer's send is refused).
 */
export async function sendReturnTimeNotice(routeId: string, opts: { automatic?: boolean; organizationId?: string; transporter?: MailTransporter } = {}): Promise<ReturnNoticeResult> {
  const route = opts.organizationId ? await getRouteForOrg(opts.organizationId, routeId) : await BusRouteModel.findById(routeId).exec();
  if (!route) throw ActionError.notFound("Bus not found");
  if (!route.returnTime) throw ActionError.validation("This bus has no return time yet.");
  const event = await eventRepository.findById(String(route.eventId));
  if (!event) throw ActionError.notFound("Event not found");
  if (!(await EventEmailModel.exists({ eventId: event._id, trigger: "bus_return_time" }))) {
    await createEventEmail(String(route.organizationId), String(event._id), {
      name: "Visszaindulás ideje",
      subject: BUS_RETURN_TIME_DEFAULTS.subject,
      body: plainTextToTemplateHtml(BUS_RETURN_TIME_DEFAULTS.message),
      trigger: "bus_return_time",
      audience: "registered",
      active: false,
    });
  }
  const plan = await systemEmailPlan(event, "bus_return_time");
  if (plan.state !== "on") {
    if (opts.automatic) return { total: 0, sent: 0, failed: 0, state: "off" };
    throw ActionError.validation("The “Bus: return time” email is switched off for this event (Emails page). Switch it on to send.");
  }
  const recipients = await returnNoticeRecipients(route);
  const result: ReturnNoticeResult = { total: recipients.length, sent: 0, failed: 0, state: "sent" };
  for (const row of recipients) {
    const ok = await sendSystemEmailToAttendee(plan, row, { transporter: opts.transporter }).catch((error) => {
      console.error("[tbook] return time notice failed", String(route._id), row.attendeeKey, error);
      return false;
    });
    if (ok) {
      await BusReturnInformModel.updateOne(
        { eventId: route.eventId, attendeeKey: row.attendeeKey },
        { $set: { routeId: route._id, bookingId: new Types.ObjectId(String(row.booking._id)), returnTime: route.returnTime, test: Boolean(row.booking.isTest), informedAt: new Date() } },
        { upsert: true },
      ).exec();
      result.sent += 1;
    } else {
      result.failed += 1;
    }
  }
  return result;
}
