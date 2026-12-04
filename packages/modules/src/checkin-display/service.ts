import { createHash, randomBytes } from "node:crypto";
import type { Types } from "mongoose";
import QRCode from "qrcode";
import { ActionError } from "@tbook/actions";
import { VoucherModel, eventRepository, type IEvent } from "@tbook/db";
import { normalizeGate, parseGateList } from "@tbook/domain";
import { parseMediaRef, readDisplayBackground, resolveModules, setEventModule, storeDisplayBackground } from "@tbook/services";
import { CheckinDisplayModel } from "./model";
import { renderGreeting, splitName, type NameOrder } from "./greeting";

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
  /** The venue's entrances ("A", "B"), normalised; empty = one entrance. */
  gates: string[];
  /** What the counter counts on a screen opened for one entrance: every entrance, or only its own. */
  counterScope: "all" | "gate";
  /** The names of everyone checked in so far, small, behind the greeting. */
  nameCloud: boolean;
  /** `/media/<hash>.webp` (uploaded on the display page) or an https:// link; "" = the theme's moving background. */
  backgroundImage: string;
  /** Hex colours; "" = the theme's. */
  nameColor: string;
  headlineColor: string;
  cloudColor: string;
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
    gates: parseGateList(text("gates")),
    counterScope: pick("counterScope", ["all", "gate"] as const, "all"),
    nameCloud: text("nameCloud") !== "no",
    backgroundImage: parseMediaRef(text("backgroundImage")) || /^https:\/\//i.test(text("backgroundImage")) ? text("backgroundImage") : "",
    nameColor: HEX.test(text("nameColor")) ? text("nameColor") : "",
    headlineColor: HEX.test(text("headlineColor")) ? text("headlineColor") : "",
    cloudColor: HEX.test(text("cloudColor")) ? text("cloudColor") : "",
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

/**
 * Sets (an upload) or clears (`null`) the event's display background. It is
 * kept in the event's module config as `backgroundImage`, next to the other
 * settings, so the module card shows it too. Returns the stored reference.
 */
export async function setDisplayBackground(organizationId: string, eventId: string, upload: Buffer | null, userId: string | null): Promise<string> {
  const event = await eventForOrg(organizationId, eventId);
  const ref = upload ? await storeDisplayBackground(organizationId, upload) : "";
  const previous = ((event.modules ?? {}) as Record<string, { enabled?: boolean; config?: Record<string, unknown> } | undefined>)[CHECKIN_DISPLAY];
  // An event without its own entry inherits "on" from its group or the default: keep it on when pinning the config here.
  const enabled = previous?.enabled ?? (await resolveModules({ organizationId, event })).isOn(CHECKIN_DISPLAY);
  await setEventModule(organizationId, eventId, CHECKIN_DISPLAY, { enabled, config: { ...(previous?.config ?? {}), backgroundImage: ref } }, userId);
  return ref;
}

/** The event's uploaded display background, for the console preview (only this organization's own upload). */
export async function eventDisplayBackground(organizationId: string, eventId: string): Promise<{ data: Buffer; contentType: string } | null> {
  const event = await eventForOrg(organizationId, eventId);
  const config = displayConfigFrom((await resolveModules({ organizationId, event })).config(CHECKIN_DISPLAY));
  return parseMediaRef(config.backgroundImage) ? readDisplayBackground(organizationId, config.backgroundImage) : null;
}

/** The event's entrances, as set in the module. */
export async function eventDisplayGates(organizationId: string, eventId: string): Promise<string[]> {
  const event = await eventForOrg(organizationId, eventId);
  return displayConfigFrom((await resolveModules({ organizationId, event })).config(CHECKIN_DISPLAY)).gates;
}

/** The display link for one entrance (`?gate=`), from the event's link. */
export function gateDisplayUrl(url: string, gate: string): string {
  return `${url}?gate=${encodeURIComponent(gate)}`;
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
  /** The guest's voucher (or "sample" for the test greeting): the same guest scanned twice is one guest on the screen. */
  key: string;
  greeting: string;
  sub: string;
  /** The guest's name as it goes into the name cloud after the greeting ("" when the cloud is off). */
  name: string;
  /** ISO time of the check-in. */
  at: string;
  test?: boolean;
}

/** One name in the cloud. */
export interface CloudName {
  id: string;
  name: string;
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
  /** The screen's entrance (normalised), or null for every entrance. */
  gate: string | null;
  /** Only when asked for (`cloud`): everyone checked in so far at this screen's entrance, oldest first. */
  cloud?: CloudName[];
}

export interface DisplayFeedOptions {
  /** The entrance the screen stands at (`?gate=` of its link); arrivals without a gate show everywhere. */
  gate?: string | null;
  /** Also return the names for the cloud (on open, and now and then to pick up undone check-ins). */
  cloud?: boolean;
  now?: Date;
}

/** How far before `since` the feed looks again, so a check-in written a moment late is not missed (the screen skips ids it has shown). */
export const FEED_OVERLAP_MS = 10_000;
export const FEED_LIMIT = 10;
/** The most names a cloud carries (the newest); the screen shows as many as fit legibly. */
export const CLOUD_LIMIT = 1500;
const EXACT = "after:";

function parseCursor(value: string | null): { at: Date; exact: boolean } | null {
  if (!value) return null;
  const exact = value.startsWith(EXACT);
  const at = new Date(exact ? value.slice(EXACT.length) : value);
  return Number.isNaN(at.getTime()) ? null : { at, exact };
}

const counted = (eventId: Types.ObjectId) => ({ eventId, isTest: { $ne: true as const }, attendeeIndex: { $gte: 0 } });
/** This entrance's check-ins, and those made without an entrance (they show on every screen). `null` also matches a missing field. */
const atGate = (gate: string | null, field = "checkedInGate") => (gate ? { [field]: { $in: [gate, null] } } : {});

/**
 * What the screen polls: the number of guests checked in, and the arrivals
 * since the last poll as ready greeting text. Nothing else about a guest
 * leaves the server (no registration numbers, e-mails or raw answers).
 * Without `since` (the screen has just opened) there are no arrivals, so
 * opening the display never replays earlier check-ins; the name cloud
 * (`cloud`) is how a reopened screen shows who is already in.
 */
export async function displayFeed(token: string, since: string | null, options: DisplayFeedOptions = {}): Promise<DisplayFeed | null> {
  const open = await openDisplay(token);
  if (!open) return null;
  const { doc, event, config } = open;
  const now = options.now ?? new Date();
  // A gate the event doesn't have (a typo in the link) is ignored: the screen then shows every entrance.
  const wanted = normalizeGate(options.gate);
  const gate = wanted && config.gates.includes(wanted) ? wanted : null;
  const scope = atGate(gate);

  const count = await VoucherModel.countDocuments({ ...counted(event._id), status: "checked_in", ...(config.counterScope === "gate" ? scope : {}) }).exec();
  let total: number | null = null;
  if (config.counterTarget === "registered") total = await VoucherModel.countDocuments({ ...counted(event._id), status: { $in: ["active", "checked_in"] } }).exec();
  else if (config.counterTarget) total = Number(config.counterTarget);

  // The full name only goes out when the screen shows it (the cloud); otherwise just the rendered greeting does.
  const nameOf = (fullName: string | null | undefined) => (config.nameCloud ? splitName(fullName ?? "", config.nameOrder).name : "");
  const parsed = parseCursor(since);
  const arrivals: DisplayArrival[] = [];
  let cursor = now.toISOString();
  if (parsed) {
    // "Now" cursors look back a little; an exact one (after a full page) carries on right after the last arrival.
    const from = parsed.exact ? parsed.at : new Date(Math.min(parsed.at.getTime(), now.getTime()) - FEED_OVERLAP_MS);
    const vouchers = await VoucherModel.find(
      { ...counted(event._id), status: "checked_in", checkedInAt: { $gte: from }, ...scope },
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
        key: String(voucher._id),
        greeting: renderGreeting(config.greeting, input),
        sub: config.subGreeting ? renderGreeting(config.subGreeting, input) : "",
        name: nameOf(voucher.displayName),
        at: new Date(voucher.checkedInAt!).toISOString(),
      });
    }
    // A full page: carry on from the last one shown, so a burst is read in order (the screen skips ids it has shown).
    const last = vouchers[vouchers.length - 1]?.checkedInAt;
    if (vouchers.length === FEED_LIMIT && last && new Date(last).getTime() > from.getTime()) cursor = `${EXACT}${new Date(last).toISOString()}`;
    // Rehearsal scans of test tickets: greeted like an arrival (with the "Teszt" badge), never counted or kept in the cloud.
    const rehearsals = await VoucherModel.find(
      { eventId: event._id, isTest: true, attendeeIndex: { $gte: 0 }, testCheckInAt: { $gte: from }, ...atGate(gate, "testCheckInGate") },
      { displayName: 1, attendeeFields: 1, testCheckInAt: 1 },
    )
      .sort({ testCheckInAt: 1, _id: 1 })
      .limit(FEED_LIMIT)
      .lean()
      .exec();
    for (const voucher of rehearsals) {
      const at = new Date(voucher.testCheckInAt!);
      const input = { fullName: voucher.displayName ?? "", order: config.nameOrder, fields: (voucher.attendeeFields ?? {}) as Record<string, unknown> };
      arrivals.push({
        // Each scan is a new arrival on the screen (the screen skips ids it has shown).
        id: `test-${String(voucher._id)}-${at.getTime()}`,
        key: String(voucher._id),
        greeting: renderGreeting(config.greeting, input),
        sub: config.subGreeting ? renderGreeting(config.subGreeting, input) : "",
        name: nameOf(voucher.displayName),
        at: at.toISOString(),
        test: true,
      });
    }
    if (doc.testAt && doc.testAt > from) {
      const input = { fullName: doc.testName || SAMPLE_TEST_NAME, order: config.nameOrder, fields: {} };
      arrivals.push({
        id: `test-${doc.testAt.getTime()}`,
        key: "sample",
        greeting: renderGreeting(config.greeting, input),
        sub: config.subGreeting ? renderGreeting(config.subGreeting, input) : "",
        name: nameOf(input.fullName),
        at: doc.testAt.toISOString(),
        test: true,
      });
    }
  }

  let cloud: CloudName[] | undefined;
  if (options.cloud && config.nameCloud) {
    const newest = await VoucherModel.find({ ...counted(event._id), status: "checked_in", ...scope }, { displayName: 1 })
      .sort({ checkedInAt: -1, _id: -1 })
      .limit(CLOUD_LIMIT)
      .lean()
      .exec();
    cloud = newest
      .reverse()
      .map((voucher) => ({ id: String(voucher._id), name: nameOf(voucher.displayName) }))
      .filter((entry) => entry.name);
  }
  return { count, total, arrivals, cursor, config, eventName: event.name, gate, ...(cloud ? { cloud } : {}) };
}

/** The screen's uploaded background picture (token-gated; only the event organization's own upload). */
export async function displayBackground(token: string): Promise<{ data: Buffer; contentType: string } | null> {
  const open = await openDisplay(token);
  if (!open || !parseMediaRef(open.config.backgroundImage)) return null;
  return readDisplayBackground(String(open.doc.organizationId), open.config.backgroundImage);
}
