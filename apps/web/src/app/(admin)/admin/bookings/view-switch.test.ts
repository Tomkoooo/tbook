import { describe, expect, it } from "vitest";
import { viewSwitchHref, viewSwitchQuery } from "./view-switch";

describe("viewSwitchQuery", () => {
  it("carries the tag, search and event from the bookings list to the guest list", () => {
    const query = viewSwitchQuery({ "f.tags": "Díjazott", search: "megyeri", "f.eventName": "e1", "f.status": "paid", page: "3", sort: "-total" }, "attendees");
    expect(query.get("view")).toBe("attendees");
    expect(query.getAll("f.tags")).toEqual(["Díjazott"]);
    expect(query.get("search")).toBe("megyeri");
    expect(query.get("f.eventName")).toBe("e1");
    // Booking status, page and sort are the bookings list's own.
    expect(query.has("f.status")).toBe(false);
    expect(query.has("page")).toBe(false);
    expect(query.has("sort")).toBe(false);
  });

  it("maps a booking's check-in filter to the guest's door status and back", () => {
    expect(viewSwitchQuery({ "f.guests": "in" }, "attendees").get("f.status")).toBe("checked_in");
    expect(viewSwitchQuery({ "f.guests": "not_in" }, "attendees").get("f.status")).toBe("active");
    expect(viewSwitchQuery({ "f.status": "checked_in" }, "bookings").get("f.guests")).toBe("in");
    expect(viewSwitchQuery({ "f.status": "active" }, "bookings").get("f.guests")).toBe("not_in");
    expect(viewSwitchQuery({ "f.status": ["active", "checked_in"] }, "bookings").has("f.guests")).toBe(false);
  });

  it("takes the legacy ?tag= link and keeps only one tag on the way back to bookings", () => {
    expect(viewSwitchQuery({ tag: "VIP" }, "attendees").getAll("f.tags")).toEqual(["VIP"]);
    expect(viewSwitchQuery({ view: "attendees", "f.tags": ["VIP", "Díjazott"] }, "bookings").getAll("f.tags")).toEqual(["VIP"]);
  });

  it("builds a bare path when nothing is shared", () => {
    expect(viewSwitchHref("/admin/bookings", { view: "attendees", "f.status": ["active", "checked_in"] }, "bookings")).toBe("/admin/bookings");
    expect(viewSwitchHref("/admin/bookings", {}, "attendees")).toBe("/admin/bookings?view=attendees");
  });
});
