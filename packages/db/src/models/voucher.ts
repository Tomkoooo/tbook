import mongoose, { Schema, type Document, type Model, Types } from "mongoose";
import { voucherDeliveryChannels, voucherStatuses, type Voucher } from "@tbook/schemas";

/** Ported from the legacy plugin's models/TBookVoucher.ts. */
export interface IVoucher extends Document, Omit<Voucher, "id" | "organizationId" | "eventId" | "bookingId"> {
  organizationId: Types.ObjectId | null;
  eventId: Types.ObjectId;
  bookingId: Types.ObjectId;
}

const EventSnapshotSchema = new Schema(
  {
    name: { type: String, required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    startTime: { type: String, default: null },
    endTime: { type: String, default: null },
    locationAddress: { type: String, default: "" },
  },
  { _id: false },
);

const DeliverySchema = new Schema(
  {
    to: { type: String, required: true },
    name: { type: String, default: "" },
    at: { type: Date, required: true },
    via: { type: String, enum: voucherDeliveryChannels, required: true },
  },
  { _id: false },
);

const VoucherSchema = new Schema<IVoucher>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "TBookOrganization", default: null, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "TBookEvent", required: true, index: true },
    bookingId: { type: Schema.Types.ObjectId, ref: "TBookBooking", required: true, index: true },
    attendeeIndex: { type: Number, required: true }, // negative = the guest left the booking (see removeAttendeeIndex)
    attendeeId: { type: String, default: null },
    registrationNumber: { type: String, default: null },
    tags: { type: [String], default: [], index: true },
    validDate: { type: String, default: null },
    token: { type: String, required: true, unique: true, index: true },
    status: { type: String, enum: voucherStatuses, default: "active", index: true },
    displayName: { type: String, required: true },
    attendeeFields: { type: Schema.Types.Mixed, default: {} },
    eventSnapshot: { type: EventSnapshotSchema, required: true },
    pdfFileName: { type: String, default: null },
    emailedAt: { type: Date, default: null },
    lastSentToEmail: { type: String, default: null },
    lastSentToName: { type: String, default: null },
    deliveries: { type: [DeliverySchema], default: [] },
    checkedInAt: { type: Date, default: null },
    checkedInByUserId: { type: String, default: null },
    checkedInGate: { type: String, default: null },
    isTest: { type: Boolean, default: false },
    testCheckInAt: { type: Date, default: null },
    testCheckInGate: { type: String, default: null },
  },
  { timestamps: true },
);

VoucherSchema.index({ bookingId: 1, attendeeIndex: 1 }, { unique: true });
VoucherSchema.index({ eventId: 1, status: 1 });
VoucherSchema.index({ eventId: 1, registrationNumber: 1 });
VoucherSchema.index({ eventId: 1, testCheckInAt: 1 }, { partialFilterExpression: { isTest: true } });

export const VoucherModel: Model<IVoucher> =
  mongoose.models.TBookVoucher ?? mongoose.model<IVoucher>("TBookVoucher", VoucherSchema, "tbookvouchers");
