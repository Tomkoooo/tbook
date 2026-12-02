import { describe, expect, it } from "vitest";
import { renderGreeting, splitName } from "./greeting";
import { displayConfigFrom, DEFAULT_GREETING } from "./service";

describe("renderGreeting", () => {
  it("greets by given name, Hungarian married names by their own given name", () => {
    expect(renderGreeting(DEFAULT_GREETING, { fullName: "Kovács Anna", order: "family_first" })).toBe("Üdvözlünk, Anna!");
    expect(renderGreeting(DEFAULT_GREETING, { fullName: "Horváthné Kostyó Mónika", order: "family_first" })).toBe("Üdvözlünk, Mónika!");
    expect(renderGreeting(DEFAULT_GREETING, { fullName: "Varga Istvánné", order: "family_first" })).toBe("Üdvözlünk, Varga Istvánné!");
  });

  it("splits given-name-first names when told so", () => {
    expect(renderGreeting("Welcome, {{firstName}} {{lastName}}!", { fullName: "Anna  Kovács", order: "given_first" })).toBe("Welcome, Anna Kovács!");
    expect(splitName("Kovács Anna Mária", "family_first")).toEqual({ name: "Kovács Anna Mária", firstName: "Anna Mária", lastName: "Kovács" });
  });

  it("shows the full name and registration answers", () => {
    const input = { fullName: "dr. Kiss Péter", order: "family_first" as const, fields: { munkaltato: "MVM Démász", tags: ["A", "B"], nested: { x: 1 } } };
    expect(renderGreeting("{{name}}", input)).toBe("dr. Kiss Péter");
    expect(renderGreeting("{{ field.munkaltato }}", input)).toBe("MVM Démász");
    expect(renderGreeting("{{field.tags}}", input)).toBe("A, B");
    expect(renderGreeting("{{field.nested}}", input)).toBe("");
  });

  it("renders unknown placeholders and missing answers empty, and tidies the spaces they leave", () => {
    expect(renderGreeting("Szia {{nope}} {{firstName}} !", { fullName: "Tóth Béla", order: "family_first" })).toBe("Szia Béla!");
    expect(renderGreeting("{{field.missing}}", { fullName: "Tóth Béla", order: "family_first" })).toBe("");
  });

  it("copes with an empty name", () => {
    expect(renderGreeting(DEFAULT_GREETING, { fullName: "  ", order: "family_first" })).toBe("Üdvözlünk,!");
    expect(splitName("Kiss", "family_first")).toEqual({ name: "Kiss", firstName: "Kiss", lastName: "" });
  });

  it("leaves markup as plain text (the screen never renders it as HTML)", () => {
    expect(renderGreeting("{{name}}", { fullName: "<b>Kiss</b> Anna", order: "family_first" })).toBe("<b>Kiss</b> Anna");
  });
});

describe("displayConfigFrom", () => {
  it("fills defaults and drops invalid values", () => {
    const config = displayConfigFrom({ greeting: "", theme: "pink", accentColor: "red", logoUrl: "http://x", greetingSeconds: "99", counterTarget: "abc" });
    expect(config).toMatchObject({ greeting: DEFAULT_GREETING, theme: "mvm", accentColor: "", logoUrl: "", greetingSeconds: 30, counterTarget: "", showCounter: true, animation: "confetti", counterLabel: "Beléptetett vendég" });
  });

  it("keeps valid settings", () => {
    const config = displayConfigFrom({ theme: "light", accentColor: "#00A0E3", counterTarget: "registered", showCounter: "no", greetingSeconds: "8", nameOrder: "given_first", animation: "glow" });
    expect(config).toMatchObject({ theme: "light", accentColor: "#00A0E3", counterTarget: "registered", showCounter: false, greetingSeconds: 8, nameOrder: "given_first", animation: "glow" });
    expect(displayConfigFrom({ counterTarget: "800" }).counterTarget).toBe("800");
  });
});
