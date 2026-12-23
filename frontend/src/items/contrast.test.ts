import { describe, expect, it } from "vitest";
import { blendOf, mayOffer, retakeText } from "./contrast";

describe("Retake on paper (B3, §2.7)", () => {
  it("dark or very light stretches only, when the check fires", () => {
    expect(blendOf({ check: true, stretches: [{ luminance: 0.1 }] })).toBe("dark");
    expect(blendOf({ check: true, stretches: [{ luminance: 0.9 }] })).toBe("light");
    expect(blendOf({ check: true, stretches: [{ luminance: 0.5 }] })).toBeNull();
    expect(blendOf({ check: false, stretches: [{ luminance: 0.1 }] })).toBeNull();
    expect(blendOf({ check: true, stretches: [{ luminance: 0.1 }, { luminance: 0.9 }] })).toBeNull();
    expect(blendOf(null)).toBeNull();
  });
  it("never on screens, once a shot, twice a walk", () => {
    const base = { blend: "dark" as const, offered: [] as string[], shotId: "laptop.lid" };
    expect(mayOffer(base)).toBe(true);
    expect(mayOffer({ ...base, screenOn: true })).toBe(false);
    expect(mayOffer({ ...base, offered: ["laptop.lid"] })).toBe(false);
    expect(mayOffer({ ...base, offered: ["a", "b"] })).toBe(false);
    // Both kinds in one walk, on different photos: each still gets its line
    expect(mayOffer({ ...base, blend: "light", shotId: "laptop.charger", offered: ["laptop.lid"] })).toBe(true);
  });
  it("says paper for dark, a dark cloth for light", () => {
    expect(retakeText("Lid closed", "dark").lead).toBe("Lid closed: dark edges blend into the surface.");
    expect(retakeText("Lid closed", "dark").link).toBe("Retake on paper");
    expect(retakeText("Lid closed", "light").link).toBe("Retake on a dark cloth");
  });
});
