import mongoose, { Schema, type Document, type Model, Types } from "mongoose";

/**
 * The check-in display ("kivetítő") link of an event: a projector page that
 * shows how many guests are in and greets each one as they are checked in.
 * Only the token's hash is stored; the link is the access.
 */
export interface ICheckinDisplay extends Document {
  organizationId: Types.ObjectId;
  eventId: Types.ObjectId;
  tokenHash: string;
  tokenHint: string;
  createdBy: string | null;
  rotatedAt: Date;
  /** "Test greeting" from the console: shown once on open displays, no voucher involved. */
  testAt: Date | null;
  testName: string;
  createdAt: Date;
  updatedAt: Date;
}

const CheckinDisplaySchema = new Schema<ICheckinDisplay>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "TBookOrganization", required: true, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "TBookEvent", required: true, unique: true },
    tokenHash: { type: String, required: true, unique: true },
    tokenHint: { type: String, default: "" },
    createdBy: { type: String, default: null },
    rotatedAt: { type: Date, required: true },
    testAt: { type: Date, default: null },
    testName: { type: String, default: "" },
  },
  { timestamps: true },
);

export const CheckinDisplayModel: Model<ICheckinDisplay> =
  mongoose.models.TBookCheckinDisplay ?? mongoose.model<ICheckinDisplay>("TBookCheckinDisplay", CheckinDisplaySchema, "tbookcheckindisplays");
