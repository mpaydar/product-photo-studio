import { expect, it } from "vitest";
import { levelOf } from "./level";
import { heldReason, SHUTTER_MODE, shutterGate, shutterModeFor } from "./shutter";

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

it("never held: no motion data, the angles the phone can't judge, a blind round, quick shooting after the first", () => {
  // No motion data: no level, nothing held
  expect(shutterGate(shutterModeFor("hold", { view: "front" }), undefined).held).toBe(false);
  // Under, close-up, together
  expect(shutterModeFor("hold", { free: true, view: "top" })).toBe("tip");
  // A blind round
  expect(shutterModeFor("hold", { blind: true, view: "front" })).toBe("tip");
  // Many photos, no angle asked: the first waits for the level, the rest don't
  expect(shutterModeFor("hold", { multiple: true, taken: 0 })).toBe("hold");
  expect(shutterModeFor("hold", { multiple: true, taken: 1 })).toBe("tip");
  // ...but with an angle asked for, every one waits; and a guided shot always does
  expect(shutterModeFor("hold", { multiple: true, view: "front", taken: 3 })).toBe("hold");
  expect(shutterModeFor("hold", { view: "front" })).toBe("hold");
  expect(shutterGate(shutterModeFor("hold", { view: "front" }), tilted).held).toBe(true);
  // Tip and off stay as they are
  expect(shutterModeFor("tip", { view: "front" })).toBe("tip");
  expect(shutterModeFor("off", { blind: true })).toBe("off");
});

it("a held shutter says why, in a few words", () => {
  expect(heldReason(tilted, "front")).toBe("Level the phone");
  expect(heldReason(aimedLow, "front")).toBe("Aim straight on");
  expect(heldReason(levelOf({ pitch: 40, roll: 0 }, "top"), "top")).toBe("Hold it flat");
  expect(heldReason(levelOf({ pitch: 10, roll: 0 }, "three-quarter"), "three-quarter")).toBe("Aim at 45°");
});
