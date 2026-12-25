import { expect, it } from "vitest";
import { levelOf } from "./level";
import { SHUTTER_MODE, shutterGate } from "./shutter";

const level = levelOf({ pitch: 0, roll: 0 }, "front");
const tilted = levelOf({ pitch: 0, roll: 10 }, "front");
const aimedLow = levelOf({ pitch: 20, roll: 0 }, "front");

it("today: tips only, the shutter never held", () => {
  expect(SHUTTER_MODE).toBe("tip");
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
