import { describe, expect, it } from "vitest";
import { admit, emptySetup, readSetup, type PrintSetup } from "./store";

const opened = (keys: string[], patch: Partial<PrintSetup> = {}) => admit({ ...emptySetup(), ...patch }, keys);

describe("photos that finish while the print screen is open", () => {
  it("join the list checked while the seller hasn't edited it", () => {
    const s = admit(opened(["a", "b"]), ["a", "b", "c"]);
    expect(s.seen).toEqual(["a", "b", "c"]);
    expect(s.off).toEqual([]);
  });
  it("join unchecked once the seller left an item out or moved one", () => {
    const s = admit({ ...opened(["a", "b"]), off: ["b"], edited: true }, ["a", "b", "c", "d"]);
    expect(s.off).toEqual(["b", "c", "d"]);
  });
  it("keep every price and detail the seller typed", () => {
    const before: PrintSetup = {
      ...opened(["a", "b"]),
      prices: { a: "25", b: "Make an offer" },
      details: { ...emptySetup().details, title: "Big Garage Sale", zip: "12345" },
      featured: ["b"],
      order: ["b", "a"],
      edited: true,
    };
    const after = admit(before, ["b", "a", "c"]);
    expect(after.prices).toEqual({ a: "25", b: "Make an offer" });
    expect(after.details).toEqual(before.details);
    expect(after.featured).toEqual(["b"]);
    expect(after.order).toEqual(["b", "a"]);
    expect(after.prices.c).toBeUndefined();
  });
  it("changes nothing when nothing is new, so the screen doesn't loop", () => {
    const s = opened(["a", "b"]);
    expect(admit(s, ["b", "a"])).toBe(s);
    expect(admit(s, [])).toBe(s);
  });
  it("starts an older saved setup with nothing seen and nothing edited", () => {
    const s = readSetup({ getItem: () => JSON.stringify({ prices: { a: "5" }, off: [] }) });
    expect(s.seen).toEqual([]);
    expect(s.edited).toBe(false);
    expect(admit(s, ["a"]).prices).toEqual({ a: "5" });
  });
});
