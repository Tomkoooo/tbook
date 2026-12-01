import { ActionError } from "@tbook/actions";
import { eventRepository, type IBooking, type IEvent } from "@tbook/db";
import { isFieldVisible } from "@tbook/domain";
import { bookingEventContext, cancelBookingAttendee, editBookingAttendee, editableFieldSchema, resolveModules } from "@tbook/services";
import type { AttendeeFieldDef, AttendeeFieldValue, BookingAttendee } from "@tbook/schemas";
import { BUS_TRANSPORT, parseDeparture } from "../bus-transport";
import { busForAttendee, busRouteFields, emailOf, formatDeparture } from "../bus-transport/service";
import { captainAccessForEmail } from "../bus-transport/captain";
import { busWaitlistPosition } from "../bus-transport/waitlist";
import { attendeeKeyOf, findAttendeeByCode, toEventAttendees } from "../shared/attendees";
import { sendSystemEmailToAttendee, systemEmailPlan } from "../event-emails/service";
import { eventSiteUrl, fillTemplate, moduleMailTransporter, sendModuleMail } from "../shared/mail";

export const GUEST_PORTAL = "guest-portal";

/**
 * Guest self-service for an event's website: a guest finds their own
 * registration with their registration number or their identifying answer
 * (e.g. employee ID), sees its details (bus, captain, rules), changes
 * answers, or cancels. No login: the code is the key, so lookups are
 * rate-limited by the API, contact details are masked (unless the module
 * setting `showContactUnmasked` is "yes"), and the
 * identifying answers themselves can't be changed here.
 */
export interface GuestPortalConfig {
  allowEdit?: "yes" | "no";
  allowCancel?: "yes" | "no";
  /** Comma-separated question keys guests may not change (identifying/unique ones never can). */
  lockedFields?: string;
  /**
   * Last moment (Budapest time, e.g. "2026-11-24 16:00") to book or change a bus seat. After it: no new
   * seats (the bus routes show as closed, only the bus waitlist is offered), and a guest who holds a seat can't
   * change it (the bus question and `busFieldKeys` are locked) but can still drop it (`canDropBus`): the seat is
   * freed, nobody is moved up or emailed. Everything else stays editable. Empty: no deadline.
   */
  busChangesCloseAt?: string;
  /** Comma-separated question keys that count as "the bus" besides the bus-route question (e.g. transzfer). */
  busFieldKeys?: string;
  /** "yes": the guest sees their own email and phone unmasked (`masked: false`). Default: masked. */
  showContactUnmasked?: "yes" | "no";
  cancelSubject?: string;
  cancelMessage?: string;
}

export const GUEST_PORTAL_DEFAULTS = {
  cancelSubject: "Regisztráció lemondva – {{event}}",
  cancelMessage:
    "Szia {{name}}!\n\nA(z) {{event}} eseményre szóló regisztrációdat ({{registrationNumber}}) lemondtuk, a QR-kódod már nem érvényes.\n\nHa meggondolod magad, amíg van szabad hely, a weboldalon újra jelentkezhetsz: {{siteUrl}}\n\nÜdv,\nA szervezők",
};


interface Found {
  booking: IBooking;
  attendeeIndex: number;
  event: IEvent;
  config: GuestPortalConfig;
}

function plain<T>(value: T): T {
  return typeof (value as { toObject?: () => T }).toObject === "function" ? (value as unknown as { toObject: () => T }).toObject() : value;
}

/** `preview`: the request carries the group's preview key — draft events and test registrations are visible. */
export interface GuestPortalOptions {
  preview?: boolean;
}

export interface LookupGuestOptions extends GuestPortalOptions {
  /** Absolute base of the captain page links in `captainOf` (e.g. "https://tbook.sironic.hu"); without it `captainOf` is left out. */
  captainBaseUrl?: string;
}

async function portalEvent(eventId: string, groupId: string | null, opts: GuestPortalOptions = {}): Promise<{ event: IEvent; config: GuestPortalConfig }> {
  const event = await eventRepository.findById(eventId);
  if (!event || (groupId && String(event.groupId) !== groupId) || (event.status === "draft" && !opts.preview)) throw ActionError.notFound("Az esemény nem található.");
  const modules = await resolveModules({ organizationId: event.organizationId ? String(event.organizationId) : null, event });
  if (!modules.isOn(GUEST_PORTAL)) throw ActionError.notFound("Ennél az eseménynél nem érhető el az önkiszolgálás.");
  return { event, config: modules.config<GuestPortalConfig>(GUEST_PORTAL) };
}

function identifyingKeys(schema: AttendeeFieldDef[]): string[] {
  return schema.filter((field) => field.identifier || field.unique).map((field) => field.key);
}

/** Finds the guest a code belongs to: a registration number, or an identifying answer. */
export async function findGuest(eventId: string, code: string, groupId: string | null = null, opts: GuestPortalOptions = {}): Promise<Found> {
  const { event, config } = await portalEvent(eventId, groupId, opts);
  if (!code.trim()) throw ActionError.validation("Add meg a regisztrációs számodat vagy az azonosítódat.");
  // Test registrations only for a request with the preview key (searched first).
  const hit = await findAttendeeByCode(event, code, { includeTest: opts.preview });
  if (!hit) throw ActionError.notFound("Ezzel a kóddal nem találtunk regisztrációt.");
  return { ...hit, event, config };
}

function maskEmail(value: string): string {
  const [user, domain] = value.split("@");
  if (!domain) return "***";
  return `${user!.slice(0, 1)}***@${domain}`;
}

function maskPhone(value: string): string {
  const digits = value.replace(/\D+/g, "");
  return digits.length <= 3 ? "***" : `***${digits.slice(-3)}`;
}

function isContactField(field: AttendeeFieldDef): boolean {
  return field.type === "email" || field.type === "phone" || /phone|telefon|e-?mail/i.test(field.key);
}

function changesOpen(event: IEvent): boolean {
  return new Date(event.startDate).getTime() > Date.now();
}

/** True once the configured bus-change deadline has passed (an unreadable value means no deadline). */
export function busChangesClosed(config: GuestPortalConfig, event: IEvent, now = Date.now()): boolean {
  const raw = (config.busChangesCloseAt ?? "").trim();
  if (!raw) return false;
  const at = parseDeparture(raw, new Date(event.startDate));
  return at != null && now >= at.getTime();
}

/** The questions that count as "the bus": the bus-route question(s) and `busFieldKeys` (default `transzfer`). */
function busKeys(schema: AttendeeFieldDef[], config: GuestPortalConfig): string[] {
  return [...busRouteFields(schema).map((field) => field.key), ...(config.busFieldKeys ?? "transzfer").split(",").map((key) => key.trim()).filter(Boolean)];
}

function lockedKeys(schema: AttendeeFieldDef[], config: GuestPortalConfig, busClosed = false): string[] {
  const configured = (config.lockedFields ?? "").split(",").map((key) => key.trim()).filter(Boolean);
  return [...new Set([...identifyingKeys(schema), ...configured, ...(busClosed ? busKeys(schema, config) : [])])];
}

/**
 * True when the answers after an edit give up the bus: every bus-route question is empty or hidden (e.g.
 * transfer "nem"), so no seat and no bus-waitlist answer is left. Used to let a guest drop a locked seat.
 */
export function dropsBus(schema: AttendeeFieldDef[], answers: Record<string, AttendeeFieldValue>): boolean {
  const routes = busRouteFields(schema);
  return routes.length > 0 && routes.every((field) => !isFieldVisible(field, answers) || String(answers[field.key] ?? "").trim() === "");
}

export interface GuestView {
  eventId: string;
  eventName: string;
  registrationNumber: string | null;
  name: string;
  /** Answers; contact details are masked. */
  fields: Record<string, AttendeeFieldValue>;
  /** The form, for an edit screen: every question with its live options and whether the guest may change it. */
  form: Array<AttendeeFieldDef & { editable: boolean; masked: boolean }>;
  bus: {
    code: string;
    /** The guest's stop (multi-stop bus) or the bus's own pickup. */
    city: string;
    pickupPoint: string;
    departureAt: string | null;
    departure: string;
    /** Added: the bus's name (its own city field), e.g. "Szombathely–Győr–Tatabánya". */
    routeName: string;
    /** Added: the chosen stop's index on a multi-stop bus, else null. */
    stopIndex: number | null;
    returnInfo: string;
    captainName: string;
    captainPhone: string;
    /** Added: the return departure the captain chose ("00:30"), "" until chosen. */
    returnTime: string;
  } | null;
  /** Added: on the bus waitlist ("értesítést kérek"): 1 = next in line; null otherwise. */
  busWaitlist: { position: number } | null;
  /** The bus module's transfer rules text (e.g. the 15-minute wait rule). */
  transferRules: string;
  canEdit: boolean;
  canCancel: boolean;
  /**
   * Added: the guest holds a bus seat and may give it up here (also after the bus deadline, when the bus
   * questions are locked): send the transfer "no" answer and an empty bus answer to the update.
   */
  canDropBus: boolean;
  /**
   * Added (lookup only): the buses this guest captains (their e-mail is the bus's captain e-mail), each
   * with a signed link to the captain page that works for 24 hours. Empty for other guests and test
   * registrations.
   */
  captainOf?: Array<{ code: string; city: string; url: string }>;
  /** Added: present (true) only for a test registration. */
  test?: true;
}

export async function guestView(found: Found): Promise<GuestView> {
  const { booking, attendeeIndex, event, config } = found;
  const { ctx } = await bookingEventContext(booking);
  const schema = await editableFieldSchema(booking, ctx);
  const attendee = plain(booking.attendees![attendeeIndex]!) as BookingAttendee;
  const row = toEventAttendees(booking)[attendeeIndex]!;
  const bus = await busForAttendee(booking, attendeeIndex);
  // After the deadline only a guest who holds a seat is locked (no change, no bus cancel). Guests without a seat
  // may still ask for the bus waitlist: the bus question then offers nothing but that option.
  const seatLocked = busChangesClosed(config, event) && Boolean(bus?.route);
  const locked = new Set(lockedKeys(schema, config, seatLocked));
  const open = changesOpen(event);
  const unmasked = ["yes", "true"].includes(String(config.showContactUnmasked ?? ""));
  const masked = (field: AttendeeFieldDef) => !unmasked && isContactField(field);
  const fields: Record<string, AttendeeFieldValue> = {};
  for (const field of schema) {
    const value = attendee.fields?.[field.key];
    if (value == null) continue;
    fields[field.key] = masked(field) ? (field.type === "email" || /mail/i.test(field.key) ? maskEmail(String(value)) : maskPhone(String(value))) : value;
  }
  const route = bus?.route ?? null;
  const busOn = ctx.modules.isOn(BUS_TRANSPORT);
  const waitPosition = busOn ? await busWaitlistPosition(String(event._id), attendeeKeyOf(booking, attendee, attendeeIndex), Boolean(booking.isTest)) : null;
  return {
    eventId: String(event._id),
    eventName: event.name,
    registrationNumber: attendee.registrationNumber ?? null,
    name: row.displayName,
    fields,
    form: schema.map((field) => ({ ...field, editable: open && config.allowEdit !== "no" && !locked.has(field.key), masked: masked(field) })),
    bus:
      route && busOn
        ? {
            code: route.code,
            // The guest's stop on a multi-stop bus.
            city: bus!.stop.city,
            pickupPoint: bus!.stop.pickupPoint,
            departureAt: bus!.stop.departureAt ? bus!.stop.departureAt.toISOString() : null,
            departure: formatDeparture(bus!.stop.departureAt),
            routeName: route.city,
            stopIndex: bus!.stop.index,
            returnInfo: route.returnInfo,
            captainName: route.captainName,
            captainPhone: route.captainPhone,
            returnTime: route.returnTime ?? "",
          }
        : null,
    busWaitlist: waitPosition != null ? { position: waitPosition } : null,
    transferRules: busOn ? (ctx.modules.config<{ transferRules?: string }>(BUS_TRANSPORT).transferRules ?? "") : "",
    canEdit: open && config.allowEdit !== "no",
    canCancel: open && config.allowCancel !== "no" && booking.totalHuf <= 0,
    canDropBus: open && config.allowEdit !== "no" && Boolean(route && busOn),
    ...(booking.isTest ? { test: true as const } : {}),
  };
}

export async function lookupGuest(eventId: string, code: string, groupId: string | null = null, opts: LookupGuestOptions = {}): Promise<GuestView> {
  const found = await findGuest(eventId, code, groupId, opts);
  const view = await guestView(found);
  if (opts.captainBaseUrl === undefined) return view;
  return { ...view, captainOf: await guestCaptainOf(found, opts.captainBaseUrl) };
}

/** The buses the found guest captains, matched on their e-mail; none for a test registration or with the bus module off. */
async function guestCaptainOf(found: Found, baseUrl: string): Promise<NonNullable<GuestView["captainOf"]>> {
  const { booking, attendeeIndex, event } = found;
  if (booking.isTest) return [];
  const { ctx } = await bookingEventContext(booking);
  if (!ctx.modules.isOn(BUS_TRANSPORT)) return [];
  const row = toEventAttendees(booking)[attendeeIndex];
  if (!row) return [];
  const base = baseUrl.replace(/\/+$/, "");
  return (await captainAccessForEmail(String(event._id), emailOf(row))).map((access) => ({ code: access.code, city: access.city, url: `${base}${access.path}` }));
}

/** Changes the guest's own answers; locked and masked-but-unchanged answers keep their stored value. */
export async function updateGuest(eventId: string, code: string, input: Record<string, unknown>, groupId: string | null = null, opts: GuestPortalOptions = {}): Promise<GuestView> {
  const found = await findGuest(eventId, code, groupId, opts);
  const view = await guestView(found);
  if (!view.canEdit) throw ActionError.forbidden("Ezt a regisztrációt már nem lehet módosítani.");
  const current = (plain(found.booking.attendees![found.attendeeIndex]!) as BookingAttendee).fields ?? {};
  // After the bus deadline the bus questions of a guest with a seat are locked, but giving the seat up is allowed:
  // the bus answers of the input are taken when, together, they leave no bus (seat freed, kept as a soft delete).
  const bus = new Set(busKeys(view.form, found.config));
  const busLocked = view.canDropBus && view.form.some((field) => bus.has(field.key) && !field.editable);
  const busInput = Object.fromEntries(Object.entries(input).filter(([key]) => bus.has(key)).map(([key, value]) => [key, String(value ?? "").slice(0, 2000)]));
  const dropping = busLocked && Object.keys(busInput).length > 0 && dropsBus(view.form, { ...current, ...busInput });
  const editable = (field: (typeof view.form)[number]) => field.editable || (dropping && bus.has(field.key) && !field.identifier && !field.unique);
  const fields: Record<string, AttendeeFieldValue> = {};
  for (const field of view.form) {
    if (!editable(field) || !(field.key in input)) continue;
    const raw = input[field.key];
    if (field.masked && String(raw ?? "") === String(view.fields[field.key] ?? "")) continue;
    fields[field.key] = typeof raw === "number" ? raw : typeof raw === "boolean" ? String(raw) : String(raw ?? "").slice(0, 2000);
  }
  // Answers to questions that are now hidden (e.g. bus after "no transfer") are dropped.
  const merged = { ...current, ...fields };
  for (const field of view.form) if (!isFieldVisible(field, merged) && field.key in merged) fields[field.key] = "";
  const updated = await editBookingAttendee(String(found.booking._id), found.attendeeIndex, fields, {
    by: "guest",
    lockedKeys: view.form.filter((field) => !editable(field)).map((field) => field.key),
    ...(dropping ? { softDeleteKeys: [...bus] } : {}),
  });
  // Automatic emails after the change (e.g. the bus email once a bus is picked) are sent by the
  // event-emails module's edit hook, the same for guest and organizer edits.
  return guestView({ ...found, booking: updated });
}

export async function cancelGuest(
  eventId: string,
  code: string,
  reason: string,
  groupId: string | null = null,
  opts: GuestPortalOptions = {},
): Promise<{ cancelled: true; registrationNumber: string | null; test?: true }> {
  const found = await findGuest(eventId, code, groupId, opts);
  const view = await guestView(found);
  if (!view.canCancel) throw ActionError.forbidden("Ezt a regisztrációt itt nem lehet lemondani. Kérjük, keresd a szervezőket.");
  await cancelBookingAttendee(String(found.booking._id), found.attendeeIndex, { by: "guest", reason: reason.slice(0, 500) });
  return { cancelled: true, registrationNumber: view.registrationNumber, ...(found.booking.isTest ? { test: true as const } : {}) };
}

/**
 * Release hook: a cancelled guest (by themselves on the site, or by an
 * organizer) gets a short confirmation email. One per cancelled attendee.
 */
export async function sendCancellationEmails(booking: IBooking): Promise<void> {
  const event = await eventRepository.findById(String(booking.eventId));
  if (!event) return;
  const modules = await resolveModules({ organizationId: event.organizationId ? String(event.organizationId) : null, event });
  if (!modules.isOn(GUEST_PORTAL)) return;
  // Precedence: the event's "booking_cancelled" email (switched off = nothing is sent) > module settings text > built-in text.
  const plan = await systemEmailPlan(event, "booking_cancelled");
  if (plan.state === "off") return;
  const config = modules.config<GuestPortalConfig>(GUEST_PORTAL);
  const siteUrl = await eventSiteUrl(event);
  const schema = (booking.attendeeFieldSchema ?? []) as AttendeeFieldDef[];
  const emailField = schema.find((field) => field.type === "email");
  for (const row of toEventAttendees(booking)) {
    if (plan.state === "on") {
      await sendSystemEmailToAttendee(plan, row, { transporter: moduleMailTransporter() }).catch((error) => console.error("[tbook] cancellation email failed", String(booking._id), row.attendeeKey, error));
      continue;
    }
    const to = (emailField ? String(row.fields[emailField.key] ?? "").trim() : "") || booking.customer?.email || "";
    const values = { name: row.displayName, event: event.name, registrationNumber: row.registrationNumber ?? booking.registrationNumber ?? "", siteUrl };
    try {
      await sendModuleMail(event, {
        to,
        subject: fillTemplate(config.cancelSubject?.trim() || GUEST_PORTAL_DEFAULTS.cancelSubject, values),
        text: fillTemplate(config.cancelMessage?.trim() || GUEST_PORTAL_DEFAULTS.cancelMessage, values),
        test: Boolean(booking.isTest),
      });
    } catch (error) {
      console.error("[tbook] cancellation email failed", String(booking._id), row.attendeeKey, error);
    }
  }
}
