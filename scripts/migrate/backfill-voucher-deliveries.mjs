#!/usr/bin/env node
/**
 * Fills `tbookvouchers.deliveries` (who each ticket reached) for tickets
 * sent before the field existed (T-5), so the "voucher to every guest"
 * e-mail skips people who already have their ticket and the booking page
 * shows the history:
 *
 *  - `emailedAt` + `lastSentToEmail` set → one `via: "booking"` entry (the
 *    booking's combined e-mail, or an admin re-send of it);
 *  - every successful event e-mail send (`tbookemaildeliveries`, status
 *    "sent", mode auto/manual) of an e-mail that attached the ticket PDF or
 *    used {{qrCode}} → one `via: "event_email"` entry on that guest's
 *    voucher (matched by attendee id, or "<bookingId>:<index>").
 *
 * Additive and idempotent: an entry with the same address and time is
 * never added twice, nothing else on the voucher changes. Undo: unset
 * `deliveries` on the vouchers it lists (or restore them from a backup).
 *
 * Plain JS on the raw MongoDB driver, like the other migrations.
 *
 * Usage:
 *   node scripts/migrate/backfill-voucher-deliveries.mjs                 # dry run: report only
 *   node scripts/migrate/backfill-voucher-deliveries.mjs --apply
 *   node scripts/migrate/backfill-voucher-deliveries.mjs --event=<id> --uri=mongodb://host/db
 */
import { MongoClient, ObjectId } from "mongodb";

const QR_TOKEN = /\{\{\s*qrCode\s*\}\}/;

const sameEntry = (a, b) => String(a.to).trim().toLowerCase() === String(b.to).trim().toLowerCase() && new Date(a.at).getTime() === new Date(b.at).getTime();

/** Pure read: the entries to add per voucher. */
export async function computeDeliveryBackfill(db, { eventId = null } = {}) {
  const vouchers = db.collection("tbookvouchers");
  const eventFilter = eventId ? { eventId: new ObjectId(eventId) } : {};

  /** voucherId → { voucher, add: [] } */
  const pending = new Map();
  const queue = (voucher, entry) => {
    const key = String(voucher._id);
    const slot = pending.get(key) ?? { voucher, add: [] };
    const known = [...(voucher.deliveries ?? []), ...slot.add];
    if (!known.some((existing) => sameEntry(existing, entry))) slot.add.push(entry);
    if (slot.add.length > 0) pending.set(key, slot);
  };

  // 1. The booking e-mail (all tickets of the booking, to the booker or a re-send address).
  const emailed = await vouchers
    .find({ ...eventFilter, emailedAt: { $ne: null }, lastSentToEmail: { $nin: [null, ""] } })
    .project({ _id: 1, bookingId: 1, attendeeIndex: 1, deliveries: 1, emailedAt: 1, lastSentToEmail: 1, lastSentToName: 1 })
    .toArray();
  let fromBooking = 0;
  for (const voucher of emailed) {
    // Already logged by the new code (any entry): the booking send is in there.
    if ((voucher.deliveries ?? []).length > 0) continue;
    queue(voucher, { to: voucher.lastSentToEmail, name: voucher.lastSentToName ?? "", at: voucher.emailedAt, via: "booking" });
    fromBooking += 1;
  }

  // 2. Event e-mails that carried the guest's ticket (PDF or QR).
  const ticketEmails = await db
    .collection("tbookeventemails")
    .find({ ...eventFilter })
    .project({ _id: 1, attachTicket: 1, body: 1 })
    .toArray();
  const carrying = ticketEmails.filter((email) => email.attachTicket === true || QR_TOKEN.test(String(email.body ?? ""))).map((email) => email._id);
  let fromEventEmails = 0;
  let unmatched = 0;
  if (carrying.length > 0) {
    const sends = await db
      .collection("tbookemaildeliveries")
      .find({ emailId: { $in: carrying }, status: "sent", mode: { $in: ["auto", "manual"] }, bookingId: { $ne: null } })
      .project({ bookingId: 1, recipientKey: 1, to: 1, name: 1, sentAt: 1 })
      .toArray();
    const bookingIds = [...new Set(sends.map((send) => String(send.bookingId)))].map((id) => new ObjectId(id));
    const bookings = new Map(
      (await db.collection("tbookbookings").find({ _id: { $in: bookingIds } }).project({ _id: 1, attendees: 1 }).toArray()).map((booking) => [String(booking._id), booking]),
    );
    const voucherDocs = await vouchers.find({ bookingId: { $in: bookingIds } }).project({ _id: 1, bookingId: 1, attendeeIndex: 1, deliveries: 1 }).toArray();
    const byGuest = new Map(voucherDocs.map((voucher) => [`${String(voucher.bookingId)}:${voucher.attendeeIndex}`, voucher]));
    for (const send of sends) {
      const bookingId = String(send.bookingId);
      const booking = bookings.get(bookingId);
      let index = (booking?.attendees ?? []).findIndex((attendee) => attendee?.id && attendee.id === send.recipientKey);
      if (index < 0 && String(send.recipientKey).startsWith(`${bookingId}:`)) index = Number(String(send.recipientKey).slice(bookingId.length + 1));
      const voucher = Number.isInteger(index) && index >= 0 ? byGuest.get(`${bookingId}:${index}`) : undefined;
      if (!voucher || !send.to || send.to === "—") {
        unmatched += 1;
        continue;
      }
      const before = pending.get(String(voucher._id))?.add.length ?? 0;
      queue(pending.get(String(voucher._id))?.voucher ?? voucher, { to: send.to, name: send.name ?? "", at: send.sentAt, via: "event_email" });
      if ((pending.get(String(voucher._id))?.add.length ?? 0) > before) fromEventEmails += 1;
    }
  }

  const changes = [...pending.values()];
  return { changes, fromBooking, fromEventEmails, unmatched };
}

/** Writes the entries (oldest first). Returns the number of vouchers modified. */
export async function applyDeliveryBackfill(db, changes) {
  if (changes.length === 0) return 0;
  const ops = changes.map(({ voucher, add }) => ({
    updateOne: { filter: { _id: voucher._id }, update: { $push: { deliveries: { $each: add, $sort: { at: 1 } } } } },
  }));
  const written = await db.collection("tbookvouchers").bulkWrite(ops, { ordered: false });
  return written.modifiedCount;
}

function parseArgs(argv) {
  const flags = { apply: false, eventId: null, uri: process.env.DATABASE_URL };
  for (const arg of argv) {
    if (arg === "--apply") flags.apply = true;
    else if (arg === "--dry-run") flags.apply = false;
    else if (arg.startsWith("--uri=")) flags.uri = arg.slice("--uri=".length);
    else if (arg.startsWith("--event=")) flags.eventId = arg.slice("--event=".length);
    else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return flags;
}

async function main() {
  const { apply, eventId, uri } = parseArgs(process.argv.slice(2));
  if (!uri) {
    console.error("DATABASE_URL is not set (or pass --uri=mongodb://host/tbook-admin)");
    process.exit(2);
  }
  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db();
    const { changes, fromBooking, fromEventEmails, unmatched } = await computeDeliveryBackfill(db, { eventId });
    console.log(`Vouchers to update:          ${changes.length}`);
    console.log(`  booking e-mail entries:    ${fromBooking}`);
    console.log(`  event e-mail entries:      ${fromEventEmails}`);
    console.log(`  sends with no voucher:     ${unmatched} (skipped)`);
    if (changes.length === 0) {
      console.log("Nothing to add.");
      return;
    }
    if (!apply) {
      console.log("\nDry run: nothing written. Add --apply to write. Ids:");
      for (const { voucher, add } of changes.slice(0, 50)) console.log(`  ${String(voucher._id)}  + ${add.map((entry) => `${entry.via}→${entry.to}`).join(", ")}`);
      if (changes.length > 50) console.log(`  … and ${changes.length - 50} more`);
      return;
    }
    const modified = await applyDeliveryBackfill(db, changes);
    console.log(`\nUpdated ${modified} voucher(s). Undo: $unset deliveries on these ids, or restore them from the backup.`);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
