/**
 * The Bookings | Attendees toggle keeps the filters both views share, so
 * "tag = Díjazott" on the bookings list opens the guest list of exactly those
 * guests (and back). Shared: the search, the event, the guest tag, and the
 * check-in state — "someone checked in" on a booking is "checked in" on a
 * guest. Filters only one view knows (booking status, invoice, answers) are
 * dropped, the page and sort start over.
 */

type Params = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value)?.trim() || undefined;
const all = (value: string | string[] | undefined): string[] => (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);

export function viewSwitchQuery(params: Params, to: "bookings" | "attendees"): URLSearchParams {
  const out = new URLSearchParams();
  if (to === "attendees") out.set("view", "attendees");
  const search = first(params.search);
  if (search) out.set("search", search);
  for (const event of all(params["f.eventName"])) out.append("f.eventName", event);
  // Bookings take one tag (plus the legacy ?tag=); the guest list takes several, so only the first carries back.
  const tags = all(params["f.tags"]).length > 0 ? all(params["f.tags"]) : all(params.tag);
  for (const tag of to === "attendees" ? tags : tags.slice(0, 1)) out.append("f.tags", tag);

  if (to === "attendees") {
    const checkIn = first(params["f.guests"]) ?? first(params.checkIn);
    if (checkIn === "in") out.set("f.status", "checked_in");
    if (checkIn === "not_in") out.set("f.status", "active");
  } else {
    const status = all(params["f.status"]);
    if (status.length === 1 && status[0] === "checked_in") out.set("f.guests", "in");
    if (status.length === 1 && status[0] === "active") out.set("f.guests", "not_in");
  }
  return out;
}

export function viewSwitchHref(basePath: string, params: Params, to: "bookings" | "attendees"): string {
  const query = viewSwitchQuery(params, to).toString();
  return query ? `${basePath}?${query}` : basePath;
}
