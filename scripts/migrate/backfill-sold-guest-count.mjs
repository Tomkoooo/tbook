#!/usr/bin/env node
/**
 * Reconciles `tbookevents.soldGuestCount` and `vipSoldCount` from the
 * actual booking rows. Both count guests (attendees), not bookings: a
 * booking of 3 guests holds 3 places. VIP guests (`vipGuests`) sit in the
 * VIP pool, the rest plus the places held for open waitlist offers in the
 * regular one — the same split createPendingBooking reserves.
 *
 * Why this exists: the legacy plugin treated `soldGuestCount` as a
 * vestigial field and derived remaining capacity by aggregating
 * `tbookbookings` on every check. This rebuild makes the counter
 * authoritative — `eventRepository.reserveCapacity` guards capacity with
 * `$expr` against it (packages/db/src/repositories/event-repository.ts) to
 * close the legacy oversell race. Pointing the new app at a legacy
 * `tbook-admin` database without running this first means every event
 * reads as `soldGuestCount: 0`, i.e. fully available, and the new app
 * would happily oversell.
 *
 * Run it against the legacy DB before the first launch, and again after
 * any out-of-band booking edit made directly in the database.
 *
 * Deliberately plain JS on the raw MongoDB driver rather than Mongoose:
 * this is a data reconciliation against the legacy collection names, so it
 * should not depend on the app's model layer (or on any TS build step).
 *
 * Usage:
 *   node scripts/migrate/backfill-sold-guest-count.mjs --dry-run
 *   node scripts/migrate/backfill-sold-guest-count.mjs
 *   DATABASE_URL=mongodb://host/tbook-admin node scripts/migrate/backfill-sold-guest-count.mjs
 *
 * Flags:
 *   --dry-run          report what would change, write nothing
 *   --all-events       also reconcile events with no capacity cap (default:
 *                      only events where capacity is set, since those are
 *                      the only ones reserveCapacity consults)
 *   --event=<id>       only this event (e.g. a read-only --dry-run check of one event)
 *   --uri=<mongodb://> override DATABASE_URL
 */
import { MongoClient, ObjectId } from "mongodb";

/**
 * Statuses that hold a live capacity reservation. Mirrors the service
 * layer exactly: createPendingBooking reserves on create, while
 * expireBooking and cancelBooking release — so pending, checkout_started,
 * paid and confirmed are the states still holding a seat. Keep in sync
 * with packages/services/src/booking-service.ts.
 */
export const RESERVING_STATUSES = ["pending", "checkout_started", "paid", "confirmed"];

/**
 * Diffs stored vs. actual reserved guest counts. Pure read — returns the
 * pending changes so both --dry-run and the real run share one code path
 * (and so the integration test can assert on the diff directly).
 */
export async function computeBackfillChanges(db, { allEvents = false, eventId = null } = {}) {
  const events = db.collection("tbookevents");
  const bookings = db.collection("tbookbookings");

  // Only capacity-capped events matter to reserveCapacity; --all-events
  // widens it so the counter is accurate everywhere (useful for admin
  // dashboards that display it regardless of a cap).
  const eventFilter = eventId ? { _id: new ObjectId(eventId) } : allEvents ? {} : { capacity: { $ne: null, $exists: true } };
  const eventDocs = await events.find(eventFilter).project({ _id: 1, name: 1, capacity: 1, soldGuestCount: 1, vipCapacity: 1, vipSoldCount: 1 }).toArray();

  // One grouped pass over the bookings rather than a query per event.
  const grouped = await bookings
    .aggregate([
      { $match: { status: { $in: RESERVING_STATUSES }, isTest: { $ne: true } } }, // test bookings (v1 X-TBook-Test) hold no capacity
      {
        $group: {
          _id: "$eventId",
          bookings: { $sum: 1 },
          guests: { $sum: { $ifNull: ["$guests", 0] } },
          vip: { $sum: { $min: [{ $ifNull: ["$vipGuests", 0] }, { $ifNull: ["$guests", 0] }] } },
        },
      },
    ])
    .toArray();
  const byEventId = new Map(grouped.map((row) => [String(row._id), row]));
  // Places held for a waitlist offer count as taken until it is accepted or lapses.
  const holds = await db
    .collection("tbookwaitlistentries")
    .aggregate([
      { $match: { status: "offered", isTest: { $ne: true } } },
      { $group: { _id: "$eventId", held: { $sum: { $ifNull: ["$heldGuests", 0] } } } },
    ])
    .toArray();
  const heldByEventId = new Map(holds.map((row) => [String(row._id), row.held]));

  const changes = [];
  const report = [];
  for (const event of eventDocs) {
    const row = byEventId.get(String(event._id));
    const vipActual = row?.vip ?? 0;
    const held = heldByEventId.get(String(event._id)) ?? 0;
    const actual = (row?.guests ?? 0) - vipActual + held;
    const stored = typeof event.soldGuestCount === "number" ? event.soldGuestCount : 0;
    const vipStored = typeof event.vipSoldCount === "number" ? event.vipSoldCount : 0;
    const line = { event, stored, actual, vipStored, vipActual, bookings: row?.bookings ?? 0, guests: row?.guests ?? 0, held };
    report.push(line);
    if (actual !== stored || vipActual !== vipStored) changes.push(line);
  }
  return { examined: eventDocs.length, changes, report };
}

/** Applies the diff. Returns the number of event documents modified. */
export async function applyBackfillChanges(db, changes) {
  if (changes.length === 0) return 0;
  const ops = changes.map(({ event, actual, vipActual }) => ({
    updateOne: { filter: { _id: event._id }, update: { $set: { soldGuestCount: actual, vipSoldCount: vipActual } } },
  }));
  const written = await db.collection("tbookevents").bulkWrite(ops, { ordered: false });
  return written.modifiedCount;
}

function parseArgs(argv) {
  const flags = { dryRun: false, allEvents: false, eventId: null, uri: process.env.DATABASE_URL };
  for (const arg of argv) {
    if (arg === "--dry-run") flags.dryRun = true;
    else if (arg === "--all-events") flags.allEvents = true;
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
  const { dryRun, allEvents, eventId, uri } = parseArgs(process.argv.slice(2));
  if (!uri) {
    console.error("DATABASE_URL is not set (or pass --uri=mongodb://host/tbook-admin)");
    process.exit(2);
  }

  const client = new MongoClient(uri);
  await client.connect();
  try {
    const db = client.db();
    const { examined, changes, report } = await computeBackfillChanges(db, { allEvents, eventId });

    console.log(`Events examined:   ${examined}${allEvents ? " (all)" : " (capacity-capped only)"}`);
    console.log(`Events to update:  ${changes.length}`);

    for (const { event, stored, actual, vipStored, vipActual } of changes) {
      const cap = event.capacity == null ? "uncapped" : `cap ${event.capacity}`;
      const over = event.capacity != null && actual > event.capacity ? "  ** ALREADY OVER CAPACITY **" : "";
      console.log(`  ${String(event._id)}  regular ${stored} -> ${actual}  (${cap})  VIP ${vipStored} -> ${vipActual}  ${event.name ?? "(unnamed)"}${over}`);
    }
    if (eventId) {
      for (const r of report) {
        console.log(`  ${String(r.event._id)}  ${r.bookings} live bookings, ${r.guests} guests (${r.vipActual} VIP), ${r.held} held for waitlist offers`);
        console.log(`    regular: counter ${r.stored} / real ${r.actual} / cap ${r.event.capacity ?? "none"}   VIP: counter ${r.vipStored} / real ${r.vipActual} / cap ${r.event.vipCapacity ?? "none"}`);
      }
    }

    if (changes.length === 0) {
      console.log("Already consistent — nothing written.");
      return;
    }
    if (dryRun) {
      console.log("\n--dry-run: no writes performed.");
      return;
    }

    const modified = await applyBackfillChanges(db, changes);
    console.log(`\nUpdated ${modified} event document(s).`);
  } finally {
    await client.close();
  }
}

// Only self-execute as a CLI — importing this module (e.g. from the
// integration test) must not connect to anything.
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
