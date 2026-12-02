import { createHash, randomBytes } from "node:crypto";
import type { Types } from "mongoose";
import QRCode from "qrcode";
import { ActionError } from "@tbook/actions";
import { VoucherModel, eventRepository, type IEvent } from "@tbook/db";
import { resolveModules } from "@tbook/services";
import { CheckinDisplayModel } from "./model";
import { renderGreeting, type NameOrder } from "./greeting";

export const CHECKIN_DISPLAY = "checkin-display";

export type DisplayTheme = "mvm" | "dark" | "light";
export type DisplayAnimation = "confetti" | "glow" | "none";

/** The module's settings, as the screen uses them (defaults filled in). */
export interface DisplayConfig {
  headline: string;
  greeting: string;
  subGreeting: string;
  nameOrder: NameOrder;
  showCounter: boolean;
  counterLabel: string;
  /** "" = no total; "registered" = the issued entries; a number = that number. */
  counterTarget: string;
  greetingSeconds: number;
  theme: DisplayTheme;
  accentColor: string;
  backgroundColor: string;
  logoUrl: string;
  animation: DisplayAnimation;
}

export const DEFAULT_GREETING = "Üdvözlünk, {{firstName}}!";

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Raw module config (strings, possibly empty) → the screen's settings. */
export function displayConfigFrom(raw: Record<string, unknown>): DisplayConfig {
  const text = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string).trim() : "");
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => (allowed.includes(text(key) as T) ? (text(key) as T) : fallback);
  const seconds = Number.parseInt(text("greetingSeconds"), 10);
  const target = text("counterTarget");
  return {
    headline: text("headline"),
    greeting: text("greeting") || DEFAULT_GREETING,
    subGreeting: text("subGreeting"),
    nameOrder: pick("nameOrder", ["family_first", "given_first"] as const, "family_first"),
    showCounter: text("showCounter") !== "no",
    counterLabel: text("counterLabel") || "Beléptetett vendég",
    counterTarget: target === "registered" || /^\d{1,6}$/.test(target) ? target : "",
    greetingSeconds: Number.isFinite(seconds) ? Math.min(30, Math.max(2, seconds)) : 5,
    theme: pick("theme", ["mvm", "dark", "light"] as const, "mvm"),
    accentColor: HEX.test(text("accentColor")) ? text("accentColor") : "",
    backgroundColor: HEX.test(text("backgroundColor")) ? text("backgroundColor") : "",
    logoUrl: /^https:\/\//i.test(text("logoUrl")) ? text("logoUrl") : "",
    animation: pick("animation", ["confetti", "glow", "none"] as const, "confetti"),
  };
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

async function eventForOrg(organizationId: string, eventId: string): Promise<IEvent> {
  const event = /^[a-f0-9]{24}$/i.test(eventId) ? await eventRepository.findById(eventId) : null;
  if (!event || String(event.organizationId) !== organizationId) throw ActionError.notFound("Event not found");
  return event;
}

// ---- Console -------------------------------------------------------------------------

/** The display link's state for the console (never the token itself). */
export async function getDisplayLinkState(organizationId: string, eventId: string): Promise<{ hint: string; rotatedAt: Date } | null> {
  const doc = await CheckinDisplayModel.findOne({ organizationId, eventId }).exec();
  return doc ? { hint: doc.tokenHint, rotatedAt: doc.rotatedAt } : null;
}

/** Creates the event's display link, or a new one (the old link stops working). Returns the URL once. */
export async function issueDisplayToken(organizationId: string, eventId: string, userId: string | null): Promise<string> {
  const event = await eventForOrg(organizationId, eventId);
  const token = randomBytes(24).toString("base64url");
  await CheckinDisplayModel.updateOne(
    { eventId: event._id },
    { $set: { organizationId: event.organizationId, tokenHash: hash(token), tokenHint: token.slice(-4), createdBy: userId, rotatedAt: new Date() } },
    { upsert: true },
  ).exec();
  return `${appUrl()}/display/${token}`;
}

/** A QR code (PNG data URL) for a display link, so the projector laptop or a phone opens it by scanning. */
export function displayQrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, { margin: 1, width: 320, errorCorrectionLevel: "M" });
}

export const SAMPLE_TEST_NAME = "Teszt Elek";

/** Shows one sample greeting on the open displays, so fonts and colours can be checked on the projector. */
export async function sendTestGreeting(organizationId: string, eventId: string, name = SAMPLE_TEST_NAME): Promise<void> {
  const result = await CheckinDisplayModel.updateOne(
    { organizationId, eventId },
    { $set: { testAt: new Date(), testName: name.trim().slice(0, 120) || SAMPLE_TEST_NAME } },
  ).exec();
  if (result.matchedCount === 0) throw ActionError.validation("Create the display link first.");
}

// ---- The screen (public, by token) ---------------------------------------------------

export interface PublicDisplay {
  eventName: string;
  config: DisplayConfig;
}

async function openDisplay(token: string) {
  if (!token || token.length < 20 || token.length > 100) return null;
  const doc = await CheckinDisplayModel.findOne({ tokenHash: hash(token) }).exec();
  if (!doc) return null;
  const event = await eventRepository.findById(String(doc.eventId));
  if (!event || String(event.organizationId) !== String(doc.organizationId)) return null;
  const modules = await resolveModules({ organizationId: String(doc.organizationId), event });
  if (!modules.isOn(CHECKIN_DISPLAY)) return null;
  return { doc, event, config: displayConfigFrom(modules.config(CHECKIN_DISPLAY)) };
}

export async function getDisplay(token: string): Promise<PublicDisplay | null> {
  const open = await openDisplay(token);
  return open ? { eventName: open.event.name, config: open.config } : null;
}

export interface DisplayArrival {
  id: string;
  greeting: string;
  sub: string;
  /** ISO time of the check-in. */
  at: string;
  test?: boolean;
}

export interface DisplayFeed {
  count: number;
  /** The "/ N" next to the counter, when the organizer asked for one. */
  total: number | null;
  arrivals: DisplayArrival[];
  /** Send back as `since` on the next poll (opaque). */
  cursor: string;
  /** The settings, so a change in the console reaches open screens without a reload. */
  config: DisplayConfig;
  eventName: string;
}

/** How far before `since` the feed looks again, so a check-in written a moment late is not missed (the screen skips ids it has shown). */
export const FEED_OVERLAP_MS = 10_000;
export const FEED_LIMIT = 10;
const EXACT = "after:";

function parseCursor(value: string | null): { at: Date; exact: boolean } | null {
  if (!value) return null;
  const exact = value.startsWith(EXACT);
  const at = new Date(exact ? value.slice(EXACT.length) : value);
  return Number.isNaN(at.getTime()) ? null : { at, exact };
}

const counted = (eventId: Types.ObjectId) => ({ eventId, isTest: { $ne: true as const }, attendeeIndex: { $gte: 0 } });

/**
 * What the screen polls: the number of guests checked in, and the arrivals
 * since the last poll as ready greeting text. Nothing else about a guest
 * leaves the server (no registration numbers, e-mails or raw answers).
 * Without `since` (the screen has just opened) there are no arrivals, so
 * opening the display never replays earlier check-ins.
 */
export async function displayFeed(token: string, since: string | null, now = new Date()): Promise<DisplayFeed | null> {
  const open = await openDisplay(token);
  if (!open) return null;
  const { doc, event, config } = open;
  const count = await VoucherModel.countDocuments({ ...counted(event._id), status: "checked_in" }).exec();
  let total: number | null = null;
  if (config.counterTarget === "registered") total = await VoucherModel.countDocuments({ ...counted(event._id), status: { $in: ["active", "checked_in"] } }).exec();
  else if (config.counterTarget) total = Number(config.counterTarget);

  const parsed = parseCursor(since);
  const arrivals: DisplayArrival[] = [];
  let cursor = now.toISOString();
  if (parsed) {
    // "Now" cursors look back a little; an exact one (after a full page) carries on right after the last arrival.
    const from = parsed.exact ? parsed.at : new Date(Math.min(parsed.at.getTime(), now.getTime()) - FEED_OVERLAP_MS);
    const vouchers = await VoucherModel.find(
      { ...counted(event._id), status: "checked_in", checkedInAt: { $gte: from } },
      { displayName: 1, attendeeFields: 1, checkedInAt: 1 },
    )
      .sort({ checkedInAt: 1, _id: 1 })
      .limit(FEED_LIMIT)
      .lean()
      .exec();
    for (const voucher of vouchers) {
      const input = { fullName: voucher.displayName ?? "", order: config.nameOrder, fields: (voucher.attendeeFields ?? {}) as Record<string, unknown> };
      arrivals.push({
        id: String(voucher._id),
        greeting: renderGreeting(config.greeting, input),
        sub: config.subGreeting ? renderGreeting(config.subGreeting, input) : "",
        at: new Date(voucher.checkedInAt!).toISOString(),
      });
    }
    // A full page: carry on from the last one shown, so a burst is read in order (the screen skips ids it has shown).
    const last = vouchers[vouchers.length - 1]?.checkedInAt;
    if (vouchers.length === FEED_LIMIT && last && new Date(last).getTime() > from.getTime()) cursor = `${EXACT}${new Date(last).toISOString()}`;
    if (doc.testAt && doc.testAt > from) {
      const input = { fullName: doc.testName || SAMPLE_TEST_NAME, order: config.nameOrder, fields: {} };
      arrivals.push({
        id: `test-${doc.testAt.getTime()}`,
        greeting: renderGreeting(config.greeting, input),
        sub: config.subGreeting ? renderGreeting(config.subGreeting, input) : "",
        at: doc.testAt.toISOString(),
        test: true,
      });
    }
  }
  return { count, total, arrivals, cursor, config, eventName: event.name };
}
