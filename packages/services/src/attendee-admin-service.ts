import { BookingModel, GuestTagRuleModel, VoucherModel, eventGroupRepository, eventRepository } from "@tbook/db";
import { isCheckboxChecked, normalizeUniqueValue } from "@tbook/domain";
import { buildWordSearchFilter, type AttendeeFieldDef } from "@tbook/schemas";
import { ActionError } from "@tbook/actions";

/**
 * The people behind the bookings: one row per guest who holds a ticket
 * (a voucher), with the answers they gave at registration as their own
 * columns, check-in state and tags — and, for the filtered set, how the
 * answers split (every choice question). The bookings list is one row per
 * *purchase*; this is the list the door, the caterer and the bus plan use.
 */

export interface AttendeeFieldOption {
  key: string;
  label: string;
  type: AttendeeFieldDef["type"];
  identifier: boolean;
  choices: Array<{ value: string; label: string }>;
}

export interface AttendeeListQuery {
  eventId?: string;
  search?: string;
  /** "active" = expected, "checked_in". */
  status?: string[];
  tags?: string[];
  /** `{ fieldKey: [values] }`; for a checkbox question the values are "yes" / "no". */
  answers?: Record<string, string[]>;
  sortBy?: string;
  sortDir?: "asc" | "desc";
  /** `false` skips the per-question split (an export doesn't need it). */
  withBreakdown?: boolean;
  page?: number;
  pageSize?: number;
}

export interface AttendeeRow {
  id: string;
  bookingId: string;
  eventId: string;
  eventName: string;
  name: string;
  registrationNumber: string;
  status: "active" | "checked_in";
  checkedInAt: string | null;
  tags: string[];
  buyer: string;
  /** The booking this guest is in: its registration number, the guest's 1-based position and how many guests it holds. */
  bookingRegistrationNumber: string;
  position: number;
  guestsInBooking: number;
  answers: Record<string, string>;
}

export interface AttendeeBreakdown {
  fieldKey: string;
  label: string;
  total: number;
  rows: Array<{ value: string; label: string; count: number }>;
}

export interface AttendeeListResult {
  rows: AttendeeRow[];
  total: number;
  /** How many bookings the matching guests are in — so the page can say "N guests in M bookings". */
  bookings: number;
  checkedIn: number;
  breakdowns: AttendeeBreakdown[];
  fields: AttendeeFieldOption[];
  events: Array<{ id: string; name: string }>;
  tags: string[];
}

const MAX_PAGE_SIZE = 250;
const BREAKDOWN_SCAN_LIMIT = 20000;

async function orgEvents(organizationId: string) {
  const groups = await eventGroupRepository.findByOrganizationId(organizationId);
  const perGroup = await Promise.all(groups.map((group) => eventRepository.findByGroupId(String(group._id))));
  return perGroup.flat();
}

/** The answer a checkbox question stores, as "yes" / "no" — so "yes" survives true / "on" / "Igen" alike. */
const checkboxKey = (raw: unknown) => (isCheckboxChecked(raw as never) ? "yes" : "no");
const YES_VALUES = [true, "true", "1", "on", "Igen", "x"];

/** Guests with a ticket in the organization (or in one event), filtered, sorted, paged. Another organization's event is a 404. */
export async function listAttendeesForOrg(organizationId: string, query: AttendeeListQuery = {}): Promise<AttendeeListResult> {
  const events = await orgEvents(organizationId);
  if (query.eventId && !events.some((event) => String(event._id) === query.eventId)) throw ActionError.notFound("Event not found");
  const scoped = query.eventId ? events.filter((event) => String(event._id) === query.eventId) : events;
  const eventIds = scoped.map((event) => String(event._id));

  const fieldMap = new Map<string, AttendeeFieldOption>();
  for (const event of scoped) {
    for (const field of event.attendeeFieldSchema ?? []) {
      const known = fieldMap.get(field.key);
      fieldMap.set(field.key, {
        key: field.key,
        label: known?.label || field.label || field.key,
        type: known?.type ?? field.type,
        identifier: Boolean(known?.identifier || field.identifier || field.unique),
        choices: known?.choices.length ? known.choices : (field.choices ?? []).map((choice) => ({ value: choice.value, label: choice.label })),
      });
    }
  }
  const fields = [...fieldMap.values()];
  const fieldByKey = new Map(fields.map((field) => [field.key, field]));

  const and: Array<Record<string, unknown>> = [{ eventId: { $in: eventIds } }, { status: query.status?.length ? { $in: query.status.filter((status) => status === "active" || status === "checked_in") } : { $ne: "void" } }, { attendeeIndex: { $gte: 0 } }];
  if (query.tags?.length) and.push({ tags: { $in: query.tags } });
  for (const [key, values] of Object.entries(query.answers ?? {})) {
    if (!fieldByKey.has(key) || values.length === 0) continue;
    const path = `attendeeFields.${key}`;
    if (fieldByKey.get(key)!.type === "checkbox") {
      const wantsYes = values.includes("yes");
      const wantsNo = values.includes("no");
      if (wantsYes && !wantsNo) and.push({ [path]: { $in: YES_VALUES } });
      if (wantsNo && !wantsYes) and.push({ [path]: { $nin: YES_VALUES } });
    } else {
      and.push({ [path]: { $in: values } });
    }
  }
  // Word by word, accents ignored: "megyeri zoltan", an e-mail, an employee ID or "WT50HNEG" all find the guest.
  const words = buildWordSearchFilter(query.search, ["displayName", ...fields.filter((field) => field.type !== "checkbox").map((field) => `attendeeFields.${field.key}`)], ["registrationNumber"]);
  if (words) and.push(words);
  const filter = { $and: and };

  const sortKey = query.sortBy?.startsWith("answer:") && fieldByKey.has(query.sortBy.slice(7)) ? `attendeeFields.${query.sortBy.slice(7)}` : ({ name: "displayName", registrationNumber: "registrationNumber", status: "checkedInAt", event: "eventSnapshot.name" } as Record<string, string>)[query.sortBy ?? ""] ?? "createdAt";
  const direction = query.sortDir === "asc" ? 1 : -1;
  const pageSize = Math.min(Math.max(query.pageSize ?? 25, 1), MAX_PAGE_SIZE);
  const page = Math.max(query.page ?? 1, 1);

  const [vouchers, total, checkedIn, scan, allTags, bookingIds] = await Promise.all([
    VoucherModel.find(filter)
      .sort({ [sortKey]: direction, _id: 1 })
      .collation({ locale: "hu", numericOrdering: true })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean()
      .exec(),
    VoucherModel.countDocuments(filter).exec(),
    VoucherModel.countDocuments({ $and: [...and, { status: "checked_in" }] }).exec(),
    query.withBreakdown === false ? Promise.resolve([]) : VoucherModel.find(filter, { attendeeFields: 1 }).limit(BREAKDOWN_SCAN_LIMIT).lean().exec(),
    VoucherModel.distinct("tags", { eventId: { $in: eventIds } }).exec() as Promise<string[]>,
    VoucherModel.distinct("bookingId", filter).exec(),
  ]);

  const bookings = await BookingModel.find({ _id: { $in: [...new Set(vouchers.map((voucher) => String(voucher.bookingId)))] } }, { customer: 1, registrationNumber: 1, guests: 1, attendees: 1 }).lean().exec();
  const bookingOf = new Map(bookings.map((booking) => [String(booking._id), booking]));

  const answerText = (field: AttendeeFieldOption | undefined, raw: unknown): string => {
    if (raw === null || raw === undefined || raw === "") return "";
    if (field?.type === "checkbox") return checkboxKey(raw) === "yes" ? "Igen" : "Nem";
    const text = String(raw);
    return field?.choices.find((choice) => choice.value === text)?.label ?? text;
  };

  const rows: AttendeeRow[] = vouchers.map((voucher) => {
    const stored = (voucher.attendeeFields ?? {}) as Record<string, unknown>;
    const answers: Record<string, string> = {};
    for (const field of fields) answers[field.key] = answerText(field, stored[field.key]);
    return {
      id: String(voucher._id),
      bookingId: String(voucher.bookingId),
      eventId: String(voucher.eventId),
      eventName: voucher.eventSnapshot?.name ?? "",
      name: voucher.displayName,
      registrationNumber: voucher.registrationNumber ?? "",
      status: voucher.status === "checked_in" ? "checked_in" : "active",
      checkedInAt: voucher.checkedInAt ? new Date(voucher.checkedInAt).toISOString() : null,
      tags: voucher.tags ?? [],
      buyer: bookingOf.get(String(voucher.bookingId))?.customer?.name ?? "",
      bookingRegistrationNumber: bookingOf.get(String(voucher.bookingId))?.registrationNumber ?? "",
      position: voucher.attendeeIndex + 1,
      guestsInBooking: Math.max(bookingOf.get(String(voucher.bookingId))?.attendees?.length ?? 0, bookingOf.get(String(voucher.bookingId))?.guests ?? 0, 1),
      answers,
    };
  });

  // How the filtered guests answered each choice question, most common first.
  const breakdowns: AttendeeBreakdown[] = [];
  for (const field of fields.filter((candidate) => candidate.type === "select" || candidate.type === "checkbox")) {
    const counts = new Map<string, number>();
    for (const voucher of scan) {
      const raw = ((voucher.attendeeFields ?? {}) as Record<string, unknown>)[field.key];
      const value = field.type === "checkbox" ? checkboxKey(raw) : raw === null || raw === undefined ? "" : String(raw);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const answered = [...counts.entries()].filter(([value]) => value !== "");
    if (answered.length === 0) continue;
    breakdowns.push({
      fieldKey: field.key,
      label: field.label,
      total: scan.length,
      rows: [...counts.entries()]
        .map(([value, count]) => ({
          value,
          label: value === "" ? "No answer" : field.type === "checkbox" ? (value === "yes" ? "Igen" : "Nem") : (field.choices.find((choice) => choice.value === value)?.label ?? value),
          count,
        }))
        .sort((a, b) => b.count - a.count),
    });
  }

  return {
    rows,
    total,
    bookings: bookingIds.length,
    checkedIn,
    breakdowns,
    fields,
    events: scoped.map((event) => ({ id: String(event._id), name: event.name })),
    tags: allTags.filter(Boolean).sort((a, b) => a.localeCompare(b, "hu")),
  };
}

export interface GuestTagAudit {
  tag: string;
  /** The identifying question the tag list matches on (e.g. "Törzsszám"), or null when the event has none. */
  identifierLabel: string | null;
  /** Rows of the imported tag list (one per identifying value) that give this tag. */
  ruleCount: number;
  /** Every guest with a ticket carrying the tag, and the tag-list value that tagged them (null: tagged by hand or on another answer). */
  tagged: Array<{ voucherId: string; bookingId: string; name: string; registrationNumber: string; position: number; identifier: string; ruleValue: string | null }>;
  /** Tag-list values no registered guest answered — not registered yet, or registered with a different ID. */
  waiting: string[];
}

/**
 * Why guests carry a tag: matches the event's tag list (imported rows keyed by
 * an identifying answer such as the employee ID) against the guests holding
 * a ticket. Shows which row tagged whom, which guests got the tag some other
 * way, and which rows are still waiting for a guest — the usual cause of
 * "62 on the list, 55 tagged" is a row whose ID differs from what the guest
 * typed. Read-only. Another organization's event is a 404.
 */
export async function auditGuestTag(organizationId: string, eventId: string, tag: string): Promise<GuestTagAudit> {
  const event = (await orgEvents(organizationId)).find((candidate) => String(candidate._id) === eventId);
  if (!event) throw ActionError.notFound("Event not found");
  const identifierFields = (event.attendeeFieldSchema ?? []).filter((field) => field.identifier || field.unique);
  const [rules, tagged, live] = await Promise.all([
    GuestTagRuleModel.find({ eventId, tags: tag }, { value: 1 }).lean().exec(),
    VoucherModel.find({ eventId, tags: tag, status: { $ne: "void" }, attendeeIndex: { $gte: 0 } }, { bookingId: 1, attendeeIndex: 1, displayName: 1, registrationNumber: 1, attendeeFields: 1 })
      .sort({ displayName: 1 })
      .collation({ locale: "hu" })
      .lean()
      .exec(),
    VoucherModel.find({ eventId, status: { $ne: "void" }, attendeeIndex: { $gte: 0 } }, { attendeeFields: 1 }).lean().exec(),
  ]);
  const ruleValues = new Set(rules.map((rule) => rule.value));
  const identifiersOf = (fields: unknown) => identifierFields.map((field) => normalizeUniqueValue(((fields ?? {}) as Record<string, unknown>)[field.key] as never)).filter(Boolean);
  const registered = new Set(live.flatMap((voucher) => identifiersOf(voucher.attendeeFields)));
  return {
    tag,
    identifierLabel: identifierFields[0]?.label ?? null,
    ruleCount: rules.length,
    tagged: tagged.map((voucher) => {
      const values = identifiersOf(voucher.attendeeFields);
      return {
        voucherId: String(voucher._id),
        bookingId: String(voucher.bookingId),
        name: voucher.displayName,
        registrationNumber: voucher.registrationNumber ?? "",
        position: voucher.attendeeIndex + 1,
        identifier: values.join(", "),
        ruleValue: values.find((value) => ruleValues.has(value)) ?? null,
      };
    }),
    waiting: [...ruleValues].filter((value) => !registered.has(value)).sort((a, b) => a.localeCompare(b, "hu", { numeric: true })),
  };
}
