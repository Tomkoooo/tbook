import {
  BookingModel,
  eventGroupRepository,
  eventRepository,
  voucherRepository,
  type IEvent,
  type IVoucher,
  type VoucherListFilter,
} from "@tbook/db";
import { ActionError } from "@tbook/actions";
import { normalizeRegistrationNumber } from "@tbook/domain";
import { scanVoucher, type ScanVoucherOptions, type VoucherScanResponse } from "./voucher-service";
import { dispatchWebhookEvent, voucherWebhookData } from "./webhook-service";

/**
 * Read models + write orchestration behind the admin check-in console.
 * Permission enforcement stays at the request layer (apps/web's
 * requireOrgPermission), as everywhere else in this package.
 */

/**
 * Asserts an event belongs to the acting org, by the same two-way rule the
 * booking scope uses: either the event carries the `organizationId`, or it
 * belongs to one of the org's groups. The second branch is not a nicety —
 * real production events exist with no `organizationId` field at all (see
 * scripts/migration-fixtures), and checking only the direct field would
 * make an org's own legacy events look like someone else's.
 *
 * Reports 404 rather than 403 so the event id space isn't probeable.
 */
export async function assertEventInOrg(organizationId: string, eventId: string): Promise<IEvent> {
  const event = await eventRepository.findById(eventId);
  if (!event) throw ActionError.notFound("Event not found");

  if (event.organizationId && String(event.organizationId) === organizationId) return event;

  if (event.groupId) {
    const group = await eventGroupRepository.findById(String(event.groupId));
    if (group?.organizationId && String(group.organizationId) === organizationId) return event;
  }

  throw ActionError.notFound("Event not found");
}

export interface CheckInRosterResult {
  event: { id: string; name: string; startDate: Date; endDate: Date; kind: "standard" | "day_pass" };
  vouchers: IVoucher[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  statusTotals: Array<{ status: IVoucher["status"]; count: number }>;
  checkedIn: number;
  /** Still admittable: issued and not yet scanned (void ones are excluded). */
  outstanding: number;
  /** Who made each listed voucher's booking (booking id → booker name), so a guest inside a colleague's booking reads "2nd guest, booked by …". */
  bookers: Record<string, string>;
}

/** The event's answer keys a door search looks in (free-text answers: e-mail, employee ID…; not checkboxes). */
export function searchableFieldKeys(fields: Array<{ key: string; type?: string }> | null | undefined): string[] {
  return (fields ?? []).filter((field) => field.type !== "checkbox").map((field) => field.key);
}

const MAX_PAGE_SIZE = 200;

/** The door roster for one event: who's expected, who's already scanned in. */
export async function listCheckInRosterForOrg(
  organizationId: string,
  eventId: string,
  filter: VoucherListFilter = {},
  opts: { page?: number; pageSize?: number } = {},
): Promise<CheckInRosterResult> {
  const event = await assertEventInOrg(organizationId, eventId);

  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), MAX_PAGE_SIZE);
  const page = Math.max(opts.page ?? 1, 1);

  const scoped: VoucherListFilter = filter.search ? { ...filter, searchFieldKeys: filter.searchFieldKeys ?? searchableFieldKeys(event.attendeeFieldSchema) } : filter;
  const [vouchers, total, statusTotals] = await Promise.all([
    voucherRepository.listByEvent(eventId, scoped, { limit: pageSize, skip: (page - 1) * pageSize }),
    voucherRepository.countByEvent(eventId, scoped),
    voucherRepository.aggregateStatusTotalsByEvent(eventId),
  ]);
  const bookings = vouchers.length
    ? await BookingModel.find({ _id: { $in: [...new Set(vouchers.map((voucher) => String(voucher.bookingId)))] } }, { customer: 1 }).lean().exec()
    : [];

  const byStatus = (status: IVoucher["status"]) => statusTotals.find((row) => row.status === status)?.count ?? 0;

  return {
    event: { id: String(event._id), name: event.name, startDate: event.startDate, endDate: event.endDate, kind: event.kind ?? "standard" },
    vouchers,
    total,
    page,
    pageSize,
    pageCount: Math.max(Math.ceil(total / pageSize), 1),
    statusTotals,
    checkedIn: byStatus("checked_in"),
    outstanding: byStatus("active"),
    bookers: Object.fromEntries(bookings.map((booking) => [String(booking._id), booking.customer?.name ?? ""])),
  };
}

/**
 * Admin scan. Always passes the acting org down so a voucher from another
 * tenant reads as "not found" rather than being checked in — the scanner is
 * the one surface where a stray QR code from a different event or org
 * genuinely does get presented.
 */
export async function scanVoucherAsAdmin(
  organizationId: string,
  rawToken: string,
  opts: Omit<ScanVoucherOptions, "organizationId"> = {},
): Promise<VoucherScanResponse> {
  if (opts.eventId) await assertEventInOrg(organizationId, opts.eventId);
  let outcome = await scanVoucher(rawToken, { ...opts, organizationId });
  // Not a ticket QR: a registration number typed at the door ("7K3M-9QX2").
  if (outcome.result === "invalid" && !outcome.voucher && opts.eventId) {
    const registrationNumber = normalizeRegistrationNumber(rawToken);
    const byNumber = registrationNumber ? await voucherRepository.findByRegistrationNumber(opts.eventId, registrationNumber) : null;
    if (byNumber) outcome = await scanVoucher(byNumber.token, { ...opts, organizationId });
  }

  // Only a real, first check-in is an event worth publishing — a duplicate
  // scan or an invalid code is not, or a door queue would spam integrations.
  if (outcome.result === "valid" && outcome.voucher && opts.mode !== "lookup") {
    await dispatchWebhookEvent(organizationId, "voucher.checked_in", voucherWebhookData(outcome.voucher));
  }

  return outcome;
}

/**
 * Undoes an accidental check-in. Org-scoped via the voucher's own event, so
 * a legacy voucher with no `organizationId` is still reachable by the org
 * that owns its event.
 */
export async function revertCheckInAsAdmin(organizationId: string, voucherId: string): Promise<IVoucher> {
  const voucher = await voucherRepository.findById(voucherId);
  if (!voucher) throw ActionError.notFound("Voucher not found");

  await assertEventInOrg(organizationId, String(voucher.eventId));

  const reverted = await voucherRepository.revertCheckIn(voucherId);
  if (!reverted) throw ActionError.validation("This entry is not checked in.");
  return reverted;
}

/** One-tap admit from the roster (a guest found by name, without their QR). Same rules as a scan. */
export async function checkInVoucherByIdAsAdmin(
  organizationId: string,
  eventId: string,
  voucherId: string,
  opts: Omit<ScanVoucherOptions, "organizationId" | "eventId"> = {},
): Promise<VoucherScanResponse> {
  await assertEventInOrg(organizationId, eventId);
  const voucher = await voucherRepository.findById(voucherId);
  if (!voucher || String(voucher.eventId) !== eventId) return { result: "invalid", message: "Entry not found." };
  return scanVoucherAsAdmin(organizationId, voucher.token, { ...opts, eventId });
}

/** Every entry of an event, for the arrivals export. */
export async function listAllVouchersForEventForOrg(organizationId: string, eventId: string): Promise<{ event: IEvent; vouchers: IVoucher[] }> {
  const event = await assertEventInOrg(organizationId, eventId);
  const vouchers = await voucherRepository.listByEvent(eventId, {}, { limit: 100_000, skip: 0 });
  return { event, vouchers };
}
