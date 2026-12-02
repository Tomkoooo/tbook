import { Types } from "mongoose";
import { ActionError } from "@tbook/actions";
import { bookingRepository, eventRepository, voucherRepository } from "@tbook/db";
import { sendMail, type MailTransporter } from "@tbook/services";
import { toEventAttendees } from "../shared/attendees";
import { EventEmailModel, idleState, type IEventEmail } from "./model";
import { attendeeMessage, attendeeOwnEmail, renderContextFor, ticketPerGuestRows, type TicketGuestRow } from "./service";

/**
 * "Voucher to every guest": a booking can hold several people, and the
 * booking e-mail goes only to the booker. This gives every guest their own
 * ticket at their own address — for the whole event as a manual e-mail
 * (the batched send of service.ts, with `ticketPerGuest`), or for one guest
 * from the booking page. Every send is logged on the voucher (`deliveries`).
 */

/** The preset text (Hungarian guests). Editable like any event e-mail once created. */
export const TICKET_PER_GUEST_DEFAULT = {
  name: "Belépőjegy – minden vendégnek",
  subject: "Belépőjegyed: {{eventName}}",
  body:
    "<p>Kedves {{firstName}}!</p>" +
    "<p>Csatolva küldjük a saját belépőjegyedet a(z) <strong>{{eventName}}</strong> eseményre ({{eventDate}}).</p>" +
    "<p>Regisztrációs számod: <strong>{{registrationNumber}}</strong>. Belépéskor mutasd fel a jegyen lévő QR-kódot (telefonon is jó).</p>" +
    "<p>Üdvözlettel:<br>{{organizationName}}</p>",
};

export interface TicketGuestInfo {
  bookingId: string;
  attendeeIndex: number;
  name: string;
  registrationNumber: string | null;
  bookedBy: string;
  to: string;
}

export interface TicketPerGuestSummary {
  /** Live guests of the event. */
  guests: number;
  /** Own address and an issued ticket: a "voucher to every guest" send can reach them. */
  reachable: number;
  /** …of whom the ticket already reached their own address. */
  alreadyHaveIt: number;
  /** Reachable and not yet sent: what Send would send now. */
  toSend: number;
  noAddress: TicketGuestInfo[];
  noTicket: TicketGuestInfo[];
  /** The event's ticket-per-guest e-mail(s). */
  emails: Array<{ id: string; name: string; status: string }>;
}

function info(guest: TicketGuestRow): TicketGuestInfo {
  return {
    bookingId: String(guest.row.booking._id),
    attendeeIndex: guest.row.index,
    name: guest.row.displayName,
    registrationNumber: guest.row.registrationNumber,
    bookedBy: guest.row.booking.customer?.name ?? "",
    to: guest.to,
  };
}

async function eventInOrg(organizationId: string, eventId: string) {
  const event = Types.ObjectId.isValid(eventId) ? await eventRepository.findById(eventId) : null;
  if (!event || String(event.organizationId) !== organizationId) throw ActionError.notFound("Event not found");
  return event;
}

/** The dry run behind the E-mailek card: who would get their own voucher, who already has it, who can't get one. */
export async function ticketPerGuestSummary(organizationId: string, eventId: string): Promise<TicketPerGuestSummary> {
  await eventInOrg(organizationId, eventId);
  const { sendable, noAddress, noTicket } = await ticketPerGuestRows(null, eventId);
  const alreadyHaveIt = sendable.filter((guest) => guest.hasIt).length;
  const emails = await EventEmailModel.find({ eventId, ticketPerGuest: true }).sort({ createdAt: 1 }).exec();
  return {
    guests: sendable.length + noAddress.length + noTicket.length,
    reachable: sendable.length,
    alreadyHaveIt,
    toSend: sendable.length - alreadyHaveIt,
    noAddress: noAddress.map(info),
    noTicket: noTicket.map(info),
    emails: emails.map((email) => ({ id: String(email._id), name: email.name, status: email.sendState?.status ?? "idle" })),
  };
}

/** Creates the event's "voucher to every guest" e-mail from the preset, or returns the existing one. Nothing is sent. */
export async function ensureTicketPerGuestEmail(organizationId: string, eventId: string): Promise<IEventEmail> {
  const event = await eventInOrg(organizationId, eventId);
  const existing = await EventEmailModel.findOne({ eventId: event._id, ticketPerGuest: true }).sort({ createdAt: 1 }).exec();
  if (existing) return existing;
  return EventEmailModel.create({
    organizationId: new Types.ObjectId(organizationId),
    eventId: event._id,
    ...TICKET_PER_GUEST_DEFAULT,
    trigger: "manual",
    audience: "registered",
    listId: null,
    listMatchFieldKey: null,
    conditions: null,
    attachTicket: true,
    ticketPerGuest: true,
    active: true,
    sortOrder: 0,
    sendState: idleState(),
  });
}

/**
 * One guest's own ticket, sent now by an organizer (booking page): to
 * `toEmail`, else the guest's own address. The text is the event's
 * ticket-per-guest e-mail, else the preset. Sent even if they had it.
 */
export async function sendTicketToGuest(
  organizationId: string,
  bookingId: string,
  attendeeIndex: number,
  opts: { toEmail?: string; transporter?: MailTransporter } = {},
): Promise<{ sentTo: string }> {
  const booking = Types.ObjectId.isValid(bookingId) ? await bookingRepository.findById(bookingId) : null;
  if (!booking || String(booking.organizationId) !== organizationId) throw ActionError.notFound("Booking not found");
  const row = toEventAttendees(booking).find((candidate) => candidate.index === attendeeIndex);
  if (!row) throw ActionError.notFound("Guest not found");
  const voucher = (await voucherRepository.findByBookingId(bookingId)).find((v) => v.attendeeIndex === attendeeIndex && v.status !== "void");
  if (!voucher) throw ActionError.validation("This guest has no valid ticket yet — tickets are issued once the booking is paid.");

  const to = (opts.toEmail ?? "").trim() || attendeeOwnEmail(row);
  if (!to) throw ActionError.validation("This guest has no own e-mail address. Type the address to send the ticket to.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw ActionError.validation("Enter a valid e-mail address.");

  const event = await eventRepository.findById(String(booking.eventId));
  if (!event) throw ActionError.notFound("Event not found");
  const ctx = await renderContextFor(event);
  const preset = await EventEmailModel.findOne({ eventId: event._id, ticketPerGuest: true }).sort({ createdAt: 1 }).exec();
  const template = preset ?? { ...TICKET_PER_GUEST_DEFAULT, attachTicket: true, ticketPerGuest: true };
  const message = await attendeeMessage({ subject: template.subject, body: template.body, attachTicket: true, ticketPerGuest: true }, ctx, row);
  if (!message.attachments.some((attachment) => attachment.contentType === "application/pdf")) {
    throw ActionError.validation("The ticket PDF couldn't be made for this guest.");
  }
  await sendMail(organizationId, { to, subject: message.subject, html: message.html, attachments: message.attachments, test: Boolean(booking.isTest) }, opts.transporter);
  await voucherRepository.recordDelivery(String(voucher._id), { to, name: row.displayName, via: "admin" });
  return { sentTo: to };
}
