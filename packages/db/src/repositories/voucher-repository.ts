import { Types, type QueryFilter } from "mongoose";
import { buildWordSearchFilter } from "@tbook/schemas";
import type { VoucherDelivery } from "@tbook/schemas";
import { VoucherModel, type IVoucher } from "../models/voucher";

export interface VoucherListFilter {
  status?: IVoucher["status"][];
  /**
   * Word by word, accents and case ignored: every word matches the guest's
   * name, registration number (with or without its dash) or one of their
   * answers under `searchFieldKeys` (e-mail, employee ID…).
   */
  search?: string;
  /** Attendee answer keys the search looks in; the caller takes them from the event's field schema. */
  searchFieldKeys?: string[];
  tag?: string;
}

function buildVoucherQuery(eventId: string, filter: VoucherListFilter = {}): QueryFilter<IVoucher> {
  // Test tickets (v1 X-TBook-Test) never appear in check-in lists or counts.
  const query: QueryFilter<IVoucher> = { eventId: new Types.ObjectId(eventId), isTest: { $ne: true } };
  if (filter.status && filter.status.length > 0) query.status = { $in: filter.status };
  const search = filter.search?.trim();
  if (filter.tag) query.tags = filter.tag;
  if (search) {
    const fieldPaths = [...new Set(filter.searchFieldKeys ?? [])].filter((key) => /^[\w-]+$/.test(key)).map((key) => `attendeeFields.${key}`);
    const words = buildWordSearchFilter(search, ["displayName", ...fieldPaths], ["registrationNumber"]);
    if (words) query.$and = [words];
  }
  return query;
}

export const voucherRepository = {
  findById(id: string): Promise<IVoucher | null> {
    return VoucherModel.findById(id).exec();
  },
  findByToken(token: string): Promise<IVoucher | null> {
    return VoucherModel.findOne({ token }).exec();
  },
  /** A registration number typed at the door. A live guest's entry wins; a test ticket's is found too (its scan is a rehearsal). */
  findByRegistrationNumber(eventId: string, registrationNumber: string): Promise<IVoucher | null> {
    return VoucherModel.findOne({ eventId, registrationNumber }).sort({ isTest: 1, _id: 1 }).exec();
  },
  findByBookingId(bookingId: string): Promise<IVoucher[]> {
    return VoucherModel.find({ bookingId }).sort({ attendeeIndex: 1 }).exec();
  },
  create(data: Partial<IVoucher>): Promise<IVoucher> {
    return VoucherModel.create(data);
  },
  createMany(data: Partial<IVoucher>[]): Promise<IVoucher[]> {
    return VoucherModel.create(data);
  },
  updateById(id: string, update: Partial<IVoucher>): Promise<IVoucher | null> {
    return VoucherModel.findByIdAndUpdate(id, update, { returnDocument: "after" }).exec();
  },
  /** Voids one attendee's entry and shifts the later ones down, after that attendee left the booking. */
  async removeAttendeeIndex(bookingId: string, attendeeIndex: number): Promise<void> {
    // (bookingId, attendeeIndex) is unique: park the removed entry on a fresh
    // negative index, then shift the later ones down one at a time, in order.
    const parked = await VoucherModel.countDocuments({ bookingId, attendeeIndex: { $lt: 0 } }).exec();
    await VoucherModel.updateOne(
      { bookingId, attendeeIndex },
      { $set: { attendeeIndex: -(parked + 1) } },
    ).exec();
    await VoucherModel.updateMany({ bookingId, attendeeIndex: -(parked + 1), status: { $ne: "checked_in" } }, { $set: { status: "void" } }).exec();
    const later = await VoucherModel.find({ bookingId, attendeeIndex: { $gt: attendeeIndex } }).sort({ attendeeIndex: 1 }).exec();
    for (const voucher of later) {
      await VoucherModel.updateOne({ _id: voucher._id }, { $set: { attendeeIndex: voucher.attendeeIndex - 1 } }).exec();
    }
  },
  voidAllForBooking(bookingId: string): Promise<void> {
    return VoucherModel.updateMany({ bookingId, status: { $ne: "void" } }, { $set: { status: "void" } })
      .exec()
      .then(() => undefined);
  },
  /** All vouchers for a booking share one multi-page PDF (one page per guest). */
  setPdfFileNameForBooking(bookingId: string, pdfFileName: string): Promise<void> {
    return VoucherModel.updateMany({ bookingId }, { $set: { pdfFileName } })
      .exec()
      .then(() => undefined);
  },
  /** The booking's combined e-mail went to `email`: every ticket of the booking was in it. */
  markEmailedForBooking(bookingId: string, email: string, name: string): Promise<void> {
    const at = new Date();
    return VoucherModel.updateMany(
      { bookingId },
      { $set: { emailedAt: at, lastSentToEmail: email, lastSentToName: name }, $push: { deliveries: { to: email, name, at, via: "booking" } } },
    )
      .exec()
      .then(() => undefined);
  },
  /** One ticket reached one address (its own e-mail): logged on the voucher, the latest send kept in emailedAt/lastSentTo*. */
  recordDelivery(voucherId: string, delivery: Omit<VoucherDelivery, "at"> & { at?: Date }): Promise<void> {
    const at = delivery.at ?? new Date();
    return VoucherModel.updateOne(
      { _id: voucherId },
      {
        $set: { emailedAt: at, lastSentToEmail: delivery.to, lastSentToName: delivery.name },
        $push: { deliveries: { to: delivery.to, name: delivery.name, at, via: delivery.via } },
      },
    )
      .exec()
      .then(() => undefined);
  },
  /** CAS check-in — the filter's status:"active" makes this atomic against double-scanning. */
  checkIn(voucherId: string, userId: string | null, gate: string | null = null): Promise<IVoucher | null> {
    return VoucherModel.findOneAndUpdate(
      { _id: voucherId, status: "active" },
      { $set: { status: "checked_in", checkedInAt: new Date(), checkedInByUserId: userId, checkedInGate: gate } },
      { returnDocument: "after" },
    ).exec();
  },
  /**
   * A rehearsal scan of a test ticket: only stamps when and where, so the
   * check-in display can greet it. The status never changes, so it never
   * counts as a check-in and can be scanned again and again.
   */
  recordTestCheckIn(voucherId: string, gate: string | null = null, at: Date = new Date()): Promise<IVoucher | null> {
    return VoucherModel.findOneAndUpdate(
      { _id: voucherId, isTest: true },
      { $set: { testCheckInAt: at, testCheckInGate: gate } },
      { returnDocument: "after" },
    ).exec();
  },
  /**
   * The door roster for one event: every issued voucher, newest check-ins
   * visible via `checkedInAt`. Scoping is by event rather than by org
   * because the caller (the admin check-in screen) has already resolved
   * that the event belongs to its org.
   */
  listByEvent(
    eventId: string,
    filter: VoucherListFilter = {},
    opts: { limit?: number; skip?: number } = {},
  ): Promise<IVoucher[]> {
    return VoucherModel.find(buildVoucherQuery(eventId, filter))
      .sort({ displayName: 1, attendeeIndex: 1 })
      .skip(opts.skip ?? 0)
      .limit(opts.limit ?? 100)
      .lean<IVoucher[]>()
      .exec();
  },
  countByEvent(eventId: string, filter: VoucherListFilter = {}): Promise<number> {
    return VoucherModel.countDocuments(buildVoucherQuery(eventId, filter)).exec();
  },
  /** Check-in progress per status for one event (admin dashboard + roster header). */
  aggregateStatusTotalsByEvent(eventId: string): Promise<Array<{ status: IVoucher["status"]; count: number }>> {
    return VoucherModel.aggregate<{ status: IVoucher["status"]; count: number }>([
      { $match: { eventId: new Types.ObjectId(eventId), isTest: { $ne: true } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $project: { _id: 0, status: "$_id", count: 1 } },
      { $sort: { status: 1 } },
    ]).exec();
  },
  /** Undo an accidental check-in (permission-gated to voucher:manage). */
  revertCheckIn(voucherId: string): Promise<IVoucher | null> {
    return VoucherModel.findOneAndUpdate(
      { _id: voucherId, status: "checked_in" },
      { $set: { status: "active", checkedInAt: null, checkedInByUserId: null, checkedInGate: null } },
      { returnDocument: "after" },
    ).exec();
  },
};
