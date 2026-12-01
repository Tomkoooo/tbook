import { describe, expect, it } from "vitest";
import { givenName } from "./attendees";

describe("givenName", () => {
  it("greets the given names of a Hungarian name (family name first)", () => {
    expect(givenName("Tombor Márton")).toBe("Márton");
    expect(givenName("Kovács Anna Mária")).toBe("Anna Mária");
    expect(givenName("Dr. Klepács Angéla Alexandra")).toBe("Angéla Alexandra");
    expect(givenName("Kiss")).toBe("Kiss");
    expect(givenName("  ")).toBe("");
  });

  it("skips the married name and the maiden family name (\"Horváthné Kostyó Mónika\" → Mónika)", () => {
    expect(givenName("Horváthné Kostyó Mónika")).toBe("Mónika");
    expect(givenName("Sántáné Zsótér Katalin Klára")).toBe("Katalin Klára");
    expect(givenName("Ujváriné Adai-Simon Beatrix")).toBe("Beatrix");
    expect(givenName("dr. Némethné Rédecsi Regina")).toBe("Regina");
    expect(givenName("Kovácsné Anna")).toBe("Anna");
  });

  it("greets a husband's-name form (\"Varga Istvánné\") whole: it has no own given name", () => {
    expect(givenName("Varga Istvánné")).toBe("Varga Istvánné");
    expect(givenName("Dr. Pál Zoltánné")).toBe("Pál Zoltánné");
  });

  it("does not take a name merely ending in -ne for a married name", () => {
    expect(givenName("Szabó Irène")).toBe("Irène");
    expect(givenName("Kiss Ené")).toBe("Ené");
  });

  it("takes the first name in given-first order", () => {
    expect(givenName("Anna Maria Smith", "given_first")).toBe("Anna");
    expect(givenName("Horváthné Kostyó Mónika", "given_first")).toBe("Horváthné");
  });
});
