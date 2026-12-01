import mongoose, { Schema, type Document, type Model, Types } from "mongoose";

export const questionTypes = ["rating", "choice", "matrix", "text"] as const;
export type QuestionType = (typeof questionTypes)[number];

export interface SurveyMatrixRow {
  id: string;
  label: string;
}

export interface SurveyQuestion {
  id: string;
  type: QuestionType;
  label: string;
  required: boolean;
  /** "choice": the options; "matrix": the columns (one answer per row). */
  choices: string[];
  /** "matrix" only: the rows, each answered with one of `choices`. */
  rows: SurveyMatrixRow[];
  /** "rating" only: the scale is 1..scaleMax (default RATING_MAX). */
  scaleMax: number;
  /** "rating" only: what the lowest / highest value means (e.g. "Egyáltalán nem" / "Teljesen"). */
  minLabel: string;
  maxLabel: string;
  /** The form page the question is on (1-based); the guest moves through pages with Tovább / Vissza. */
  page: number;
  /**
   * Shown only when the answer to an EARLIER "choice" question equals `equals`
   * (a hidden question is not asked, not required and stores no answer).
   * Give every question of a group the same condition to show/hide the group.
   */
  showIf: SurveyShowIf | null;
}

export interface SurveyShowIf {
  questionId: string;
  equals: string;
}

/** A stored answer: rating number, choice/text string, or for a matrix `{ rowId: column }`. */
export type SurveyAnswer = string | number | Record<string, string>;

/**
 * A feedback form for an event.
 * - "survey": filled in once per guest; the guest proves who they are with
 *   their registration number / ID, or arrives through their personal
 *   {{feedbackUrl}} link. Answers are stored without the guest's identity.
 * - "kiosk": a tablet at the venue (e.g. carried round by hostesses); anyone
 *   can answer, any number of times, through the kiosk link. `?test=1` on
 *   the link stores test answers.
 */
export interface ISurvey extends Document {
  organizationId: Types.ObjectId | null;
  eventId: Types.ObjectId;
  kind: "survey" | "kiosk";
  title: string;
  intro: string;
  thankYou: string;
  questions: SurveyQuestion[];
  active: boolean;
  /** Signs personal links; never leaves the server. */
  linkSecret: string;
  kioskTokenHash: string | null;
  kioskTokenHint: string;
  responseCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const QuestionSchema = new Schema<SurveyQuestion>(
  {
    id: { type: String, required: true },
    type: { type: String, enum: questionTypes, required: true },
    label: { type: String, required: true },
    required: { type: Boolean, default: false },
    choices: { type: [String], default: [] },
    rows: { type: [{ _id: false, id: { type: String, required: true }, label: { type: String, required: true } }], default: [] },
    scaleMax: { type: Number, default: 5 },
    minLabel: { type: String, default: "" },
    maxLabel: { type: String, default: "" },
    page: { type: Number, default: 1 },
    showIf: { type: new Schema({ questionId: { type: String, required: true }, equals: { type: String, required: true } }, { _id: false }), default: null },
  },
  { _id: false },
);

const SurveySchema = new Schema<ISurvey>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "TBookOrganization", default: null, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "TBookEvent", required: true, index: true },
    kind: { type: String, enum: ["survey", "kiosk"], default: "survey" },
    title: { type: String, required: true },
    intro: { type: String, default: "" },
    thankYou: { type: String, default: "" },
    questions: { type: [QuestionSchema], default: [] },
    active: { type: Boolean, default: true },
    linkSecret: { type: String, required: true },
    kioskTokenHash: { type: String, default: null, index: true },
    kioskTokenHint: { type: String, default: "" },
    responseCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const SurveyModel: Model<ISurvey> = mongoose.models.TBookSurvey ?? mongoose.model<ISurvey>("TBookSurvey", SurveySchema, "tbooksurveys");

/** One submitted form. No guest identity. */
export interface ISurveyResponse extends Document {
  organizationId: Types.ObjectId | null;
  eventId: Types.ObjectId;
  surveyId: Types.ObjectId;
  source: "survey" | "kiosk" | "api";
  answers: Record<string, SurveyAnswer>;
  /**
   * Set by the form for one filled-in form; a retry or a double tap sends the
   * same id, and the answer is stored once.
   */
  clientId?: string;
  /** Answered by a test registration (v1 X-TBook-Test): left out of results and exports. */
  isTest: boolean;
  createdAt: Date;
}

const SurveyResponseSchema = new Schema<ISurveyResponse>(
  {
    organizationId: { type: Schema.Types.ObjectId, default: null },
    eventId: { type: Schema.Types.ObjectId, required: true },
    surveyId: { type: Schema.Types.ObjectId, required: true, index: true },
    source: { type: String, enum: ["survey", "kiosk", "api"], required: true },
    answers: { type: Schema.Types.Mixed, default: {} },
    clientId: { type: String },
    isTest: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
SurveyResponseSchema.index({ surveyId: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: "string" } } });

export const SurveyResponseModel: Model<ISurveyResponse> =
  mongoose.models.TBookSurveyResponse ?? mongoose.model<ISurveyResponse>("TBookSurveyResponse", SurveyResponseSchema, "tbooksurveyresponses");

/**
 * "This guest has answered this survey" — kept apart from the answers, as
 * a one-way hash, so answers can't be traced back to a guest.
 */
export interface ISurveyRespondent extends Document {
  surveyId: Types.ObjectId;
  hash: string;
  isTest: boolean;
}

const SurveyRespondentSchema = new Schema<ISurveyRespondent>(
  {
    surveyId: { type: Schema.Types.ObjectId, required: true },
    hash: { type: String, required: true },
    isTest: { type: Boolean, default: false },
  },
  { timestamps: false },
);
SurveyRespondentSchema.index({ surveyId: 1, hash: 1 }, { unique: true });

export const SurveyRespondentModel: Model<ISurveyRespondent> =
  mongoose.models.TBookSurveyRespondent ?? mongoose.model<ISurveyRespondent>("TBookSurveyRespondent", SurveyRespondentSchema, "tbooksurveyrespondents");
