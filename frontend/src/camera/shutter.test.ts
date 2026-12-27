import { expect, it } from "vitest";
import { levelOf } from "./level";
import { heldReason, HOLD_MS, releasedBy, SHUTTER_MODE, shutterGate, shutterModeFor, WAY_OUT, WAY_OUT_MS, wayOutAfter } from "./shutter";

const level = levelOf({ pitch: 0, roll: 0 }, "front");
const tilted = levelOf({ pitch: 0, roll: 10 }, "front");
const aimedLow = levelOf({ pitch: 20, roll: 0 }, "front");

it("hold is the default (the user's choice); tip still holds nothing", () => {
  expect(SHUTTER_MODE).toBe("hold");
  expect(shutterGate("tip", tilted)).toEqual({ levelTips: true, held: false });
  expect(shutterGate("tip", level)).toEqual({ levelTips: true, held: false });
});

it("hold: held until level and at the angle", () => {
  expect(shutterGate("hold", tilted).held).toBe(true);
  expect(shutterGate("hold", aimedLow).held).toBe(true);
  expect(shutterGate("hold", level).held).toBe(false);
  // No sensor (a computer): never held
  expect(shutterGate("hold", undefined).held).toBe(false);
});

it("off: no level tips, nothing held", () => {
  expect(shutterGate("off", tilted)).toEqual({ levelTips: false, held: false });
});

it("never held: no motion data, the angles the phone can't judge, a blind round, many photos once taken anyway", () => {
  // No motion data: no level, nothing held
  expect(shutterGate(shutterModeFor("hold", {}), undefined).held).toBe(false);
  // Under, close-up, together
  expect(shutterModeFor("hold", { free: true })).toBe("tip");
  // A blind round
  expect(shutterModeFor("hold", { blind: true })).toBe("tip");
  // Many photos: waits until the seller takes one anyway, then not again until the camera closes
  expect(shutterModeFor("hold", {})).toBe("hold");
  expect(shutterModeFor("hold", { waived: true })).toBe("tip");
  expect(shutterModeFor("hold", {})).toBe("hold");
  expect(shutterGate(shutterModeFor("hold", {}), tilted).held).toBe(true);
  // Tip and off stay as they are
  expect(shutterModeFor("tip", {})).toBe("tip");
  expect(shutterModeFor("off", { blind: true })).toBe("off");
});

it("a held shutter says why, from the angle the level aims for, as the tip does", () => {
  expect(heldReason(tilted)).toBe("Level the phone");
  expect(heldReason(aimedLow)).toBe("Aim straight on");
  expect(heldReason(levelOf({ pitch: 40, roll: 0 }, "top"))).toBe("Hold it flat");
  expect(heldReason(levelOf({ pitch: 10, roll: 0 }, "three-quarter"))).toBe("Aim at 45°");
  // Arshia: a front shot held near flat aims straight down; the shutter says so, as the tip does
  const flatFront = levelOf({ pitch: 80, roll: 0 }, "front");
  expect(flatFront.tip).toBe("Hold the phone flat, camera straight down");
  expect(heldReason(flatFront)).toBe("Hold it flat");
});

it("the held shutter and the tip never disagree near straight down (Arshia)", () => {
  for (const view of ["free", "front"] as const) {
    const level = levelOf({ pitch: 80, roll: 0 }, view);
    expect(level.tip).toBe("Hold the phone flat, camera straight down");
    expect(heldReason(level)).toBe("Hold it flat");
  }
  expect(heldReason(levelOf({ pitch: 15, roll: 0 }, "free"))).toBe("Aim straight on");
});

it("the way out: after 3 s as before; with the glass after 10 s, or never once that is switched off", () => {
  expect(wayOutAfter(false)).toBe(HOLD_MS);
  expect([WAY_OUT, WAY_OUT_MS]).toEqual([true, 10_000]);
  expect(wayOutAfter(true)).toBe(10_000);
  expect(wayOutAfter(true, false)).toBeUndefined();
  expect(wayOutAfter(false, false)).toBe(HOLD_MS);
});

it("what let the photo go: right, or the way out; nothing where no angle was asked for or read", () => {
  const right = levelOf({ pitch: 0, roll: 0 }, "front");
  expect(releasedBy(true, right)).toBe("right");
  expect(releasedBy(true, tilted)).toBe("anyway");
  expect(releasedBy(true, undefined)).toBeUndefined();
  expect(releasedBy(false, right)).toBeUndefined();
});
