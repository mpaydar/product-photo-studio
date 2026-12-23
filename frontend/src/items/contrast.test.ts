import { describe, expect, it } from "vitest";
import { blendOf, mayOffer, retakeText } from "./contrast";

describe("Retake on paper (B3, §2.7)", () => {
  it("dark stretches only, when the check fires", () => {
    expect(blendOf({ check: true, stretches: [{ luminance: 0.1 }] })).toBe("dark");
    // White on white: no retake line in the walk (UX)
    expect(blendOf({ check: true, stretches: [{ luminance: 0.9 }] })).toBeNull();
    expect(blendOf({ check: true, stretches: [{ luminance: 0.5 }] })).toBeNull();
    expect(blendOf({ check: false, stretches: [{ luminance: 0.1 }] })).toBeNull();
    expect(blendOf({ check: true, stretches: [{ luminance: 0.1 }, { luminance: 0.9 }] })).toBe("dark");
    expect(blendOf(null)).toBeNull();
  });
  it("never on screens, once a shot, twice a walk", () => {
    const base = { blend: "dark" as const, offered: [] as string[], shotId: "laptop.lid" };
    expect(mayOffer(base)).toBe(true);
    expect(mayOffer({ ...base, screenOn: true })).toBe(false);
    expect(mayOffer({ ...base, offered: ["laptop.lid"] })).toBe(false);
    expect(mayOffer({ ...base, offered: ["a", "b"] })).toBe(false);
    expect(mayOffer({ ...base, blend: null })).toBe(false);
  });
  it("says paper, for dark edges only", () => {
    expect(retakeText("Lid closed")).toEqual({ lead: "Lid closed: dark edges blend into the surface.", link: "Retake on paper", tail: " for a cleaner edge." });
  });
});
