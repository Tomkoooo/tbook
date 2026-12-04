import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import ExcelJS from "exceljs";
import { ActionError } from "@tbook/actions";
import { BookingModel, eventRepository, type IBooking, type IEvent } from "@tbook/db";
import { resolveModules } from "@tbook/services";
import type { BookingAttendee } from "@tbook/schemas";
import { attendeeKeyOf, findAttendeeByCode } from "../shared/attendees";
import QRCode from "qrcode";
import {
  SurveyModel,
  SurveyRespondentModel,
  SurveyResponseModel,
  questionTypes,
  type ISurvey,
  type QuestionType,
  type SurveyAnswer,
  type SurveyMatrixRow,
  type SurveyQuestion,
  type SurveyShowIf,
} from "./model";

export const FEEDBACK = "feedback";
/** The default rating scale (1..5); a rating question can set its own `scaleMax` (2..SCALE_MAX_LIMIT). */
export const RATING_MAX = 5;
export const SCALE_MAX_LIMIT = 10;
export const PAGE_LIMIT = 10;

/**
 * The questions shown for the answers given so far: a question with `showIf`
 * is shown when the question it points at is itself shown and its answer
 * equals `showIf.equals`. Used by the form and by the server (hidden ones are
 * never required and their answers are dropped).
 */
export function visibleQuestions<Q extends { id: string; showIf?: SurveyShowIf | null }>(questions: Q[], answers: Record<string, unknown>): Q[] {
  const shown = new Set<string>();
  const out: Q[] = [];
  for (const question of questions) {
    const rule = question.showIf;
    if (rule && !(shown.has(rule.questionId) && answers[rule.questionId] === rule.equals)) continue;
    shown.add(question.id);
    out.push(question);
  }
  return out;
}

/** A question's rating scale top (old questions have none: RATING_MAX). */
export function scaleMaxOf(question: Pick<SurveyQuestion, "scaleMax">): number {
  const n = Number(question.scaleMax);
  return Number.isInteger(n) && n >= 2 && n <= SCALE_MAX_LIMIT ? n : RATING_MAX;
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

async function moduleOn(event: IEvent): Promise<boolean> {
  return (await resolveModules({ organizationId: event.organizationId ? String(event.organizationId) : null, event })).isOn(FEEDBACK);
}

// ---- Editing -----------------------------------------------------------------------

export interface SurveyInput {
  kind: "survey" | "kiosk";
  title: string;
  intro?: string;
  thankYou?: string;
  active?: boolean;
  questions: Array<{
    id?: string;
    type: string;
    label: string;
    required?: boolean;
    choices?: string[];
    /** matrix: row labels (strings) or `{ id?, label }` — an id (or the same label) keeps the row's stored answers. */
    rows?: Array<string | { id?: string; label: string }>;
    scaleMax?: number;
    minLabel?: string;
    maxLabel?: string;
    page?: number;
    showIf?: { questionId?: string; equals?: string } | null;
  }>;
}

const newId = () => randomBytes(5).toString("hex");
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9]{6,16}$/.test(value);

function cleanRows(raw: NonNullable<SurveyInput["questions"][number]["rows"]>, previous: SurveyMatrixRow[]): SurveyMatrixRow[] {
  const rows: SurveyMatrixRow[] = [];
  const used = new Set<string>();
  for (const item of raw.slice(0, 40)) {
    const label = String(typeof item === "string" ? item : (item?.label ?? "")).trim().slice(0, 200);
    if (!label) continue;
    const given = typeof item === "string" ? undefined : item.id;
    // Keep a row's id when it is given, or when a row with the same label existed: its answers stay attached.
    const id = [isId(given) ? given : undefined, previous.find((row) => row.label === label)?.id].find((candidate) => candidate && !used.has(candidate)) ?? newId();
    used.add(id);
    rows.push({ id, label });
  }
  return rows;
}

export function cleanQuestions(raw: SurveyInput["questions"], kind: "survey" | "kiosk", previous: SurveyQuestion[] = []): SurveyQuestion[] {
  const out: SurveyQuestion[] = [];
  const pageOf = (value: unknown) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= PAGE_LIMIT ? n : 1;
  };
  // Pages run in order: a stable sort keeps the questions of one page in the order they were given.
  const ordered = raw
    .slice(0, 40)
    .map((question, index) => ({ question, index }))
    .sort((a, b) => pageOf(a.question.page) - pageOf(b.question.page) || a.index - b.index)
    .map((item) => item.question);
  for (const question of ordered.slice(0, 30)) {
    const label = String(question.label ?? "").trim().slice(0, 300);
    if (!label) continue;
    const type = (questionTypes as readonly string[]).includes(question.type) ? (question.type as QuestionType) : "rating";
    // A kiosk is tap-only: ratings, choices and matrices.
    if (kind === "kiosk" && type === "text") throw ActionError.validation("A kiosk can only ask ratings, choices and matrices.");
    const hasChoices = type === "choice" || type === "matrix";
    const choices = hasChoices ? [...new Set((question.choices ?? []).map((c) => String(c).trim().slice(0, 100)).filter(Boolean))].slice(0, 12) : [];
    if (hasChoices && choices.length < 2) throw ActionError.validation(`“${label}” needs at least two ${type === "matrix" ? "columns" : "options"}.`);
    const id = isId(question.id) ? question.id : newId();
    const rows = type === "matrix" ? cleanRows(question.rows ?? [], previous.find((q) => q.id === id)?.rows ?? []) : [];
    if (type === "matrix" && rows.length === 0) throw ActionError.validation(`“${label}” needs at least one row.`);
    let scaleMax = RATING_MAX;
    if (type === "rating" && question.scaleMax != null && String(question.scaleMax) !== "") {
      scaleMax = Number(question.scaleMax);
      if (!Number.isInteger(scaleMax) || scaleMax < 2 || scaleMax > SCALE_MAX_LIMIT) throw ActionError.validation(`“${label}”: the scale goes from 1 to 2–${SCALE_MAX_LIMIT}.`);
    }
    const endLabel = (value: unknown) => (type === "rating" ? String(value ?? "").trim().slice(0, 60) : "");
    let showIf: SurveyShowIf | null = null;
    const ruleId = question.showIf?.questionId;
    if (ruleId) {
      const target = out.find((q) => q.id === ruleId);
      const equals = String(question.showIf?.equals ?? "");
      if (!target || target.type !== "choice") throw ActionError.validation(`“${label}”: the condition must point at an earlier choice question (same or earlier page).`);
      if (!target.choices.includes(equals)) throw ActionError.validation(`“${label}”: the condition's answer “${equals}” is not an option of “${target.label}”.`);
      showIf = { questionId: target.id, equals };
    }
    out.push({
      id,
      type,
      label,
      required: Boolean(question.required),
      choices,
      rows,
      scaleMax,
      minLabel: endLabel(question.minLabel),
      maxLabel: endLabel(question.maxLabel),
      page: pageOf(question.page),
      showIf,
    });
  }
  if (out.length === 0) throw ActionError.validation("Add at least one question.");
  return out;
}

async function eventForOrg(organizationId: string, eventId: string): Promise<IEvent> {
  const event = await eventRepository.findById(eventId);
  if (!event || String(event.organizationId) !== organizationId) throw ActionError.notFound("Event not found");
  return event;
}

export function listSurveys(eventId: string): Promise<ISurvey[]> {
  return SurveyModel.find({ eventId }).sort({ createdAt: 1 }).exec();
}

export async function getSurveyForOrg(organizationId: string, surveyId: string): Promise<ISurvey> {
  const survey = /^[a-f0-9]{24}$/i.test(surveyId) ? await SurveyModel.findById(surveyId).exec() : null;
  if (!survey || String(survey.organizationId) !== organizationId) throw ActionError.notFound("Survey not found");
  return survey;
}

export async function createSurvey(organizationId: string, eventId: string, input: SurveyInput): Promise<ISurvey> {
  const event = await eventForOrg(organizationId, eventId);
  const title = input.title.trim().slice(0, 200);
  if (!title) throw ActionError.validation("Give the survey a title.");
  return SurveyModel.create({
    organizationId: event.organizationId,
    eventId: event._id,
    kind: input.kind === "kiosk" ? "kiosk" : "survey",
    title,
    intro: (input.intro ?? "").slice(0, 2000),
    thankYou: (input.thankYou ?? "").slice(0, 1000),
    active: input.active ?? true,
    questions: cleanQuestions(input.questions, input.kind),
    linkSecret: randomBytes(32).toString("hex"),
  });
}

export async function updateSurvey(organizationId: string, surveyId: string, input: SurveyInput): Promise<ISurvey> {
  const survey = await getSurveyForOrg(organizationId, surveyId);
  const title = input.title.trim().slice(0, 200);
  if (!title) throw ActionError.validation("Give the survey a title.");
  survey.title = title;
  survey.intro = (input.intro ?? "").slice(0, 2000);
  survey.thankYou = (input.thankYou ?? "").slice(0, 1000);
  survey.active = input.active ?? survey.active;
  survey.questions = cleanQuestions(input.questions, survey.kind, survey.questions);
  return survey.save();
}

/** A survey with answers is switched off rather than deleted, so results aren't lost. */
export async function deleteSurvey(organizationId: string, surveyId: string): Promise<"deleted" | "deactivated"> {
  const survey = await getSurveyForOrg(organizationId, surveyId);
  if (survey.responseCount > 0) {
    await SurveyModel.updateOne({ _id: survey._id }, { $set: { active: false } }).exec();
    return "deactivated";
  }
  await SurveyModel.deleteOne({ _id: survey._id }).exec();
  return "deleted";
}

export async function rotateKioskToken(organizationId: string, surveyId: string): Promise<string> {
  const survey = await getSurveyForOrg(organizationId, surveyId);
  if (survey.kind !== "kiosk") throw ActionError.validation("Only a kiosk survey has a kiosk link.");
  const token = randomBytes(24).toString("base64url");
  await SurveyModel.updateOne({ _id: survey._id }, { $set: { kioskTokenHash: hash(token), kioskTokenHint: token.slice(-4) } }).exec();
  return `${appUrl()}/kiosk/${token}`;
}

/** A QR code (PNG data URL) for a kiosk link, so a tablet opens it by scanning. */
export function kioskQrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, { margin: 1, width: 320, errorCorrectionLevel: "M" });
}

// ---- Personal links ------------------------------------------------------------------

function sign(survey: Pick<ISurvey, "linkSecret">, attendeeKey: string): string {
  return createHmac("sha256", survey.linkSecret).update(attendeeKey).digest("base64url").slice(0, 32);
}

export function personalToken(survey: Pick<ISurvey, "linkSecret">, attendeeKey: string): string {
  return `${Buffer.from(attendeeKey).toString("base64url")}.${sign(survey, attendeeKey)}`;
}

export function verifyPersonalToken(survey: Pick<ISurvey, "linkSecret">, token: string): string | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const attendeeKey = Buffer.from(encoded, "base64url").toString("utf8");
  const expected = Buffer.from(sign(survey, attendeeKey));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? attendeeKey : null;
}

export async function personalFeedbackUrl(booking: IBooking, attendeeIndex: number): Promise<string> {
  const survey = await SurveyModel.findOne({ eventId: booking.eventId, kind: "survey", active: true }).sort({ createdAt: 1 }).exec();
  if (!survey) return "";
  const attendee = (booking.attendees ?? [])[attendeeIndex] as BookingAttendee | undefined;
  return `${appUrl()}/feedback/${String(survey._id)}?t=${personalToken(survey, attendeeKeyOf(booking, attendee, attendeeIndex))}`;
}

// ---- Answering -------------------------------------------------------------------------

export interface PublicSurvey {
  id: string;
  kind: "survey" | "kiosk";
  eventName: string;
  title: string;
  intro: string;
  thankYou: string;
  /** The default scale (kept for v1); each rating question has its own `scaleMax`. */
  ratingMax: number;
  questions: SurveyQuestion[];
}

/** A question as the answering form (and v1) sees it, with defaults filled in. */
export function publicQuestion(q: SurveyQuestion): SurveyQuestion {
  return {
    id: q.id,
    type: q.type,
    label: q.label,
    required: q.required,
    choices: [...q.choices],
    rows: (q.rows ?? []).map((row) => ({ id: row.id, label: row.label })),
    scaleMax: q.type === "rating" ? scaleMaxOf(q) : RATING_MAX,
    minLabel: q.minLabel ?? "",
    maxLabel: q.maxLabel ?? "",
    page: q.page >= 1 ? q.page : 1,
    showIf: q.showIf ? { questionId: q.showIf.questionId, equals: q.showIf.equals } : null,
  };
}

function toPublic(survey: ISurvey, event: IEvent): PublicSurvey {
  return {
    id: String(survey._id),
    kind: survey.kind,
    eventName: event.name,
    title: survey.title,
    intro: survey.intro,
    thankYou: survey.thankYou,
    ratingMax: RATING_MAX,
    questions: survey.questions.map(publicQuestion),
  };
}

async function openSurvey(survey: ISurvey | null): Promise<{ survey: ISurvey; event: IEvent } | null> {
  if (!survey || !survey.active) return null;
  const event = await eventRepository.findById(String(survey.eventId));
  if (!event || !(await moduleOn(event))) return null;
  return { survey, event };
}

export async function getPublicSurvey(surveyId: string, groupId: string | null = null): Promise<PublicSurvey | null> {
  if (!/^[a-f0-9]{24}$/i.test(surveyId)) return null;
  const open = await openSurvey(await SurveyModel.findById(surveyId).exec());
  if (!open || open.survey.kind !== "survey" || (groupId && String(open.event.groupId) !== groupId)) return null;
  return toPublic(open.survey, open.event);
}

export async function listPublicSurveys(eventId: string, groupId: string | null, opts: { preview?: boolean } = {}): Promise<PublicSurvey[]> {
  const event = await eventRepository.findById(eventId);
  if (!event || (groupId && String(event.groupId) !== groupId) || (event.status === "draft" && !opts.preview) || !(await moduleOn(event))) return [];
  const surveys = await SurveyModel.find({ eventId, kind: "survey", active: true }).sort({ createdAt: 1 }).exec();
  return surveys.map((survey) => toPublic(survey, event));
}

export async function getKiosk(token: string): Promise<PublicSurvey | null> {
  if (!token || token.length < 20) return null;
  const open = await openSurvey(await SurveyModel.findOne({ kioskTokenHash: hash(token), kind: "kiosk" }).exec());
  return open ? toPublic(open.survey, open.event) : null;
}

/** Who a kiosk link belongs to — enough to route a "Segítség kell" tap (no survey content). */
export async function getKioskHelpContext(token: string): Promise<{ organizationId: string; eventName: string } | null> {
  if (!token || token.length < 20) return null;
  const open = await openSurvey(await SurveyModel.findOne({ kioskTokenHash: hash(token), kind: "kiosk" }).exec());
  if (!open?.event.organizationId) return null;
  return { organizationId: String(open.event.organizationId), eventName: open.event.name };
}

function cleanAnswers(survey: ISurvey, raw: Record<string, unknown>): Record<string, SurveyAnswer> {
  const answers: Record<string, SurveyAnswer> = {};
  // Walk the questions in order: whether one is shown depends on the (cleaned) answers before it.
  const shown = new Set<string>();
  for (const question of survey.questions) {
    const rule = question.showIf;
    if (rule && !(shown.has(rule.questionId) && answers[rule.questionId] === rule.equals)) continue;
    shown.add(question.id);
    const value = raw[question.id];
    if (question.type === "matrix") {
      const given = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
      const picked: Record<string, string> = {};
      for (const row of question.rows ?? []) {
        const cell = given[row.id];
        if (cell == null || String(cell).trim() === "") continue;
        if (!question.choices.includes(String(cell))) throw ActionError.validation(`Válassz egy lehetőséget: ${question.label} – ${row.label}`);
        picked[row.id] = String(cell);
      }
      const missing = (question.rows ?? []).find((row) => !(row.id in picked));
      if (question.required && missing) throw ActionError.validation(`Kérjük, válaszolj minden sorra: ${question.label} – ${missing.label}`);
      if (Object.keys(picked).length > 0) answers[question.id] = picked;
      continue;
    }
    const empty = value == null || typeof value === "object" || String(value).trim() === "";
    if (empty) {
      if (question.required) throw ActionError.validation(`Kérjük, válaszolj erre: ${question.label}`);
      continue;
    }
    if (question.type === "rating") {
      const n = Number(value);
      const max = scaleMaxOf(question);
      if (!Number.isInteger(n) || n < 1 || n > max) throw ActionError.validation(`Válassz 1–${max} közötti értéket: ${question.label}`);
      answers[question.id] = n;
    } else if (question.type === "choice") {
      if (!question.choices.includes(String(value))) throw ActionError.validation(`Válassz egy lehetőséget: ${question.label}`);
      answers[question.id] = String(value);
    } else {
      answers[question.id] = String(value).trim().slice(0, 3000);
    }
  }
  if (Object.keys(answers).length === 0) throw ActionError.validation("Legalább egy kérdésre válaszolj.");
  return answers;
}

const cleanClientId = (value: unknown): string | undefined => (typeof value === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : undefined);

/** Stores one form. With a `clientId` a repeat (retry after a lost reply, double tap) is a no-op. */
async function record(survey: ISurvey, answers: Record<string, SurveyAnswer>, source: "survey" | "kiosk" | "api", isTest = false, clientId?: string): Promise<void> {
  if (clientId && (await SurveyResponseModel.exists({ surveyId: survey._id, clientId }))) return;
  try {
    await SurveyResponseModel.create({ organizationId: survey.organizationId, eventId: survey.eventId, surveyId: survey._id, source, answers, isTest, ...(clientId ? { clientId } : {}) });
  } catch (error) {
    if (clientId && (error as { code?: number }).code === 11000) return;
    throw error;
  }
  // Test answers don't count (results, exports and the delete rule ignore them).
  if (!isTest) await SurveyModel.updateOne({ _id: survey._id }, { $inc: { responseCount: 1 } }).exec();
}

export interface KioskSubmitOptions {
  /** One id per filled-in form (from the form): repeats are stored once. */
  clientId?: string;
  /** The kiosk link was opened with `?test=1`: a test answer, left out of results and exports. */
  test?: boolean;
}

/** True when a personal-link attendee key ("<attendee id>" or "<bookingId>:<index>") belongs to a test registration. */
async function isTestAttendeeKey(eventId: unknown, attendeeKey: string): Promise<boolean> {
  const [bookingId, index] = attendeeKey.split(":");
  const byIndex = index != null && /^[a-f0-9]{24}$/i.test(bookingId ?? "");
  const filter: Record<string, unknown> = byIndex ? { _id: bookingId, eventId } : { eventId, "attendees.id": attendeeKey };
  const booking = await BookingModel.findOne(filter, { isTest: 1 }).lean().exec();
  return Boolean(booking?.isTest);
}

/**
 * A guest's answers. They are identified by their personal link (`token`)
 * or by their registration number / ID (`code`), once per guest; what they
 * answered is stored without who they are.
 */
export async function submitSurvey(
  surveyId: string,
  input: { code?: string; token?: string; answers: Record<string, unknown> },
  source: "survey" | "api" = "survey",
  groupId: string | null = null,
  /**
   * `preview`: the API request carries the group's preview key — a draft
   * event's survey and test registrations are accepted. Without it (API) a
   * test registration is not found. A personal link (source "survey") of a
   * test guest always works; its answer is stored as a test answer.
   */
  opts: { preview?: boolean } = {},
): Promise<{ thankYou: string; test?: true }> {
  const open = /^[a-f0-9]{24}$/i.test(surveyId) ? await openSurvey(await SurveyModel.findById(surveyId).exec()) : null;
  const hidden = source === "api" && open?.event.status === "draft" && !opts.preview;
  if (!open || hidden || open.survey.kind !== "survey" || (groupId && String(open.event.groupId) !== groupId)) throw ActionError.notFound("Ez a kérdőív most nem elérhető.");
  const { survey, event } = open;
  // A personal link names its guest exactly; a typed code finds a test guest only with the preview key.
  const includeTest = source !== "api" || Boolean(opts.preview);
  const codeIncludesTest = source === "api" && Boolean(opts.preview);

  let attendeeKey: string | null = null;
  let isTest = false;
  if (input.token) {
    attendeeKey = verifyPersonalToken(survey, input.token);
    if (attendeeKey) {
      isTest = await isTestAttendeeKey(event._id, attendeeKey);
      if (isTest && !includeTest) attendeeKey = null;
    }
  }
  if (!attendeeKey && input.code) {
    const hit = await findAttendeeByCode(event, input.code, { includeTest: codeIncludesTest });
    if (hit) {
      attendeeKey = attendeeKeyOf(hit.booking, (hit.booking.attendees ?? [])[hit.attendeeIndex] as BookingAttendee | undefined, hit.attendeeIndex);
      isTest = Boolean(hit.booking.isTest);
    }
  }
  if (!attendeeKey) throw ActionError.validation("Nem találjuk a regisztrációdat. Ellenőrizd a regisztrációs számodat vagy az azonosítódat.");

  const answers = cleanAnswers(survey, input.answers ?? {});
  await SurveyRespondentModel.init();
  try {
    await SurveyRespondentModel.create({ surveyId: survey._id, hash: hash(`${String(survey._id)}:${attendeeKey}`), isTest });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw ActionError.conflict("Ezt a kérdőívet már kitöltötted. Köszönjük!", "already_answered");
    throw error;
  }
  await record(survey, answers, source, isTest);
  return isTest ? { thankYou: survey.thankYou, test: true } : { thankYou: survey.thankYou };
}

export async function submitKiosk(token: string, raw: Record<string, unknown>, opts: KioskSubmitOptions = {}): Promise<void> {
  const open = token && token.length >= 20 ? await openSurvey(await SurveyModel.findOne({ kioskTokenHash: hash(token), kind: "kiosk" }).exec()) : null;
  if (!open) throw ActionError.notFound("Ez a kioszk link nem aktív.");
  await record(open.survey, cleanAnswers(open.survey, raw), "kiosk", Boolean(opts.test), cleanClientId(opts.clientId));
}

// ---- Results ---------------------------------------------------------------------------

export interface MatrixRowResult {
  row: SurveyMatrixRow;
  answered: number;
  /** One per column, in column order. */
  counts: Array<{ label: string; count: number }>;
}

export interface QuestionResult {
  question: SurveyQuestion;
  answered: number;
  average: number | null;
  /** rating: counts for 1..scaleMax; choice: one per option. */
  counts: Array<{ label: string; count: number }>;
  /** matrix: one per row. */
  rows: MatrixRowResult[];
  texts: string[];
}

const counted = (labels: string[], values: unknown[]) => labels.map((label) => ({ label, count: values.filter((v) => v === label).length }));

function questionResult(question: SurveyQuestion, responses: Array<{ answers?: Record<string, unknown> }>): QuestionResult {
  const values = responses.map((r) => (r.answers ?? {})[question.id]).filter((v) => v != null && v !== "");
  if (question.type === "matrix") {
    const maps = values.filter((v): v is Record<string, unknown> => typeof v === "object" && !Array.isArray(v));
    const rows = (question.rows ?? []).map((row) => {
      const cells = maps.map((m) => m[row.id]).filter((v) => v != null && v !== "");
      return { row, answered: cells.length, counts: counted(question.choices, cells) };
    });
    return { question, answered: maps.length, average: null, counts: [], rows, texts: [] };
  }
  if (question.type === "rating") {
    const max = scaleMaxOf(question);
    const numbers = values.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= max);
    return {
      question,
      answered: numbers.length,
      average: numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null,
      counts: Array.from({ length: max }, (_, i) => ({ label: String(i + 1), count: numbers.filter((n) => n === i + 1).length })),
      rows: [],
      texts: [],
    };
  }
  if (question.type === "choice") return { question, answered: values.length, average: null, counts: counted(question.choices, values), rows: [], texts: [] };
  return { question, answered: values.length, average: null, counts: [], rows: [], texts: values.slice(0, 200).map(String) };
}

export async function surveyResults(
  organizationId: string,
  surveyId: string,
): Promise<{ survey: ISurvey; total: number; testCount: number; bySource: Record<string, number>; questions: QuestionResult[] }> {
  const survey = await getSurveyForOrg(organizationId, surveyId);
  const [responses, testCount] = await Promise.all([
    SurveyResponseModel.find({ surveyId: survey._id, isTest: { $ne: true } }).sort({ createdAt: -1 }).lean().exec(),
    SurveyResponseModel.countDocuments({ surveyId: survey._id, isTest: true }).exec(),
  ]);
  const bySource: Record<string, number> = {};
  for (const response of responses) bySource[response.source] = (bySource[response.source] ?? 0) + 1;
  const questions = survey.questions.map((question) => questionResult(question, responses as Array<{ answers?: Record<string, unknown> }>));
  return { survey, total: responses.length, testCount, bySource, questions };
}

function matrixColumnHeader(question: SurveyQuestion, row: SurveyMatrixRow): string {
  return `${question.label} – ${row.label}`;
}

export async function exportSurveyXlsx(organizationId: string, surveyId: string): Promise<{ fileName: string; buffer: Buffer }> {
  const survey = await getSurveyForOrg(organizationId, surveyId);
  const responses = await SurveyResponseModel.find({ surveyId: survey._id, isTest: { $ne: true } }).sort({ createdAt: 1 }).lean().exec();
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Válaszok");
  sheet.columns = [
    { header: "Időpont", key: "at", width: 20 },
    { header: "Forrás", key: "source", width: 10 },
    ...survey.questions.flatMap((q) =>
      q.type === "matrix"
        ? (q.rows ?? []).map((row) => ({ header: matrixColumnHeader(q, row), key: `${q.id}.${row.id}`, width: 18 }))
        : [{ header: q.label, key: q.id, width: q.type === "text" ? 50 : 16 }],
    ),
  ];
  sheet.getRow(1).font = { bold: true };
  for (const response of responses) {
    const answers = (response.answers ?? {}) as Record<string, unknown>;
    const row: Record<string, unknown> = { at: response.createdAt, source: response.source };
    for (const q of survey.questions) {
      const value = answers[q.id];
      if (q.type === "matrix") {
        const map = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
        for (const r of q.rows ?? []) row[`${q.id}.${r.id}`] = map[r.id] ?? "";
      } else if (value != null) {
        row[q.id] = value;
      }
    }
    sheet.addRow(row);
  }

  // Counts per question (and per matrix row), the same numbers as the admin results page.
  const summary = workbook.addWorksheet("Összesítés");
  summary.columns = [
    { header: "Kérdés", key: "question", width: 50 },
    { header: "Sor", key: "row", width: 36 },
    { header: "Válasz", key: "answer", width: 20 },
    { header: "Darab", key: "count", width: 10 },
    { header: "Arány", key: "share", width: 10 },
  ];
  summary.getRow(1).font = { bold: true };
  const share = (count: number, of: number) => (of ? Math.round((count / of) * 1000) / 10 : 0);
  for (const result of survey.questions.map((q) => questionResult(q, responses as Array<{ answers?: Record<string, unknown> }>))) {
    if (result.question.type === "matrix") {
      for (const row of result.rows) {
        for (const c of row.counts) summary.addRow({ question: result.question.label, row: row.row.label, answer: c.label, count: c.count, share: `${share(c.count, row.answered)}%` });
      }
    } else {
      for (const c of result.counts) summary.addRow({ question: result.question.label, row: "", answer: c.label, count: c.count, share: `${share(c.count, result.answered)}%` });
      if (result.average != null) summary.addRow({ question: result.question.label, row: "", answer: "Átlag", count: Math.round(result.average * 100) / 100, share: "" });
    }
  }
  summary.addRow({ question: "Összes kitöltés", count: responses.length });

  const safe = survey.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "survey";
  return { fileName: `${safe}.xlsx`, buffer: Buffer.from(await workbook.xlsx.writeBuffer()) };
}

// ---- Kiosk for signed-in staff ---------------------------------------------------------

/** The organization's kiosks that are open right now (active, module on), for staff with feedback:kiosk. */
export async function listOpenKiosks(organizationId: string): Promise<PublicSurvey[]> {
  const surveys = await SurveyModel.find({ organizationId, kind: "kiosk", active: true }).sort({ createdAt: 1 }).exec();
  const open: PublicSurvey[] = [];
  for (const survey of surveys) {
    const hit = await openSurvey(survey);
    if (hit) open.push(toPublic(hit.survey, hit.event));
  }
  return open;
}

async function openKioskForOrg(organizationId: string, surveyId: string) {
  if (!/^[a-f0-9]{24}$/i.test(surveyId)) return null;
  const survey = await SurveyModel.findOne({ _id: surveyId, organizationId, kind: "kiosk" }).exec();
  return openSurvey(survey);
}

/** One open kiosk of the organization, or null. */
export async function getKioskForOrg(organizationId: string, surveyId: string): Promise<PublicSurvey | null> {
  const open = await openKioskForOrg(organizationId, surveyId);
  return open ? toPublic(open.survey, open.event) : null;
}

/** A tap on a kiosk run by a signed-in member: stored exactly like a kiosk-link answer. */
export async function submitKioskForOrg(organizationId: string, surveyId: string, raw: Record<string, unknown>, opts: KioskSubmitOptions = {}): Promise<void> {
  const open = await openKioskForOrg(organizationId, surveyId);
  if (!open) throw ActionError.notFound("This kiosk isn't active.");
  await record(open.survey, cleanAnswers(open.survey, raw), "kiosk", Boolean(opts.test), cleanClientId(opts.clientId));
}
