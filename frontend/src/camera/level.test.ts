import { expect, it } from "vitest";
import { levelOf, screenAngle, tiltOf } from "./level";

it("reads pitch and roll from the phone's orientation", () => {
  expect(tiltOf(90, 0)).toEqual({ pitch: 0, roll: 0 }); // upright, straight ahead
  expect(tiltOf(0, 0)).toEqual({ pitch: 90, roll: 0 }); // flat, camera straight down
  expect(tiltOf(45, 0).pitch).toBeCloseTo(45, 0);
  expect(tiltOf(100, 0).pitch).toBeCloseTo(-10, 0); // leaning back: the camera points up
  // Upright and turned in its own plane, the browser's angles reach gamma ±90 (gimbal lock): 10° clockwise reads
  // beta 80, gamma 90; the gravity maths still gives the roll, with the camera straight ahead
  expect(tiltOf(80, 90)).toEqual({ pitch: 0, roll: 10 });
  expect(tiltOf(80, -90)).toEqual({ pitch: 0, roll: -10 });
  // A little of both: aiming 20° down and turned 5°
  const t = tiltOf(70, 15);
  expect(t.pitch).toBeCloseTo(19.3, 0);
  expect(t.roll).toBeGreaterThan(4);
  // The screen's turn counts: held level in each of the four turns reads level (gravity along the phone's -y, -x,
  // +y, +x), and a lean past each turn reads the same size and the same way
  expect(tiltOf(90, 0, 0).roll).toBe(0);
  expect(tiltOf(0, -90, 90).roll).toBe(0); // turned left, counter-clockwise
  expect(tiltOf(-90, 0, 180).roll).toBe(0); // upside down
  expect(tiltOf(0, 90, 270).roll).toBe(0); // turned right
  expect(tiltOf(0, 90, -90).roll).toBe(0); // the older window.orientation's -90
  const lean = (angle: number) => {
    // turned `angle` and then 10° clockwise: gravity in the phone's frame at -(angle + 10)° from its -y
    const a = ((angle + 10) * Math.PI) / 180, x = -Math.sin(a), y = -Math.cos(a);
    const beta = Math.asin(-y), gamma = Math.asin(Math.max(-1, Math.min(1, x / Math.cos(beta))));
    return tiltOf(beta * (180 / Math.PI), gamma * (180 / Math.PI) * (Math.cos(beta) < 0.01 ? 0 : 1), angle).roll;
  };
  for (const angle of [0, 90, 180, 270]) expect(Math.abs(lean(angle)), `turned ${angle}`).toBeCloseTo(10, 0);
  expect(new Set([0, 90, 180, 270].map((a) => Math.sign(lean(a)))).size).toBe(1);
});

it("says one tip: the angle first, then the horizon", () => {
  expect(levelOf({ pitch: 1, roll: 1 }, "front")).toMatchObject({ straight: true, atAngle: true, tip: undefined });
  expect(levelOf({ pitch: 20, roll: 6 }, "front").tip).toBe("Aim a little higher");
  expect(levelOf({ pitch: -12, roll: 0 }, "front").tip).toBe("Aim a little lower");
  expect(levelOf({ pitch: 2, roll: 6 }, "front").tip).toBe("Turn the phone left to level it");
  expect(levelOf({ pitch: 44, roll: -5 }, "three-quarter").tip).toBe("Turn the phone right to level it");
  // From straight above the horizon means nothing
  expect(levelOf({ pitch: 88, roll: 40 }, "top")).toMatchObject({ straight: true, atAngle: true });
  expect(levelOf({ pitch: 70, roll: 0 }, "top").tip).toBe("Hold the phone flat, camera straight down");
  // No view: only the horizon
  expect(levelOf({ pitch: 30, roll: 0 })).toMatchObject({ atAngle: true, tip: undefined });
});

it("once green, it stays green a little further out (no flicker)", () => {
  const green = levelOf({ pitch: 0, roll: 1.5 }, "front");
  expect(green.straight).toBe(true);
  expect(levelOf({ pitch: 0, roll: 2.6 }, "front", green).straight).toBe(true);
  expect(levelOf({ pitch: 0, roll: 2.6 }, "front").straight).toBe(false);
  expect(levelOf({ pitch: 0, roll: 3.5 }, "front", green).straight).toBe(false);
  expect(levelOf({ pitch: 51, roll: 0 }, "three-quarter", levelOf({ pitch: 45, roll: 0 }, "three-quarter")).atAngle).toBe(true);
});

it("the screen's turn: screen.orientation, else the older window.orientation (iOS before 16.4)", () => {
  expect(screenAngle({ orientation: { angle: 90 } }, { orientation: 0 })).toBe(90);
  expect(screenAngle({}, { orientation: 90 })).toBe(90);
  expect(screenAngle({}, { orientation: -90 })).toBe(-90);
  expect(screenAngle(undefined, undefined)).toBe(0);
  expect(screenAngle({}, {})).toBe(0);
  // -90 and 270 are the same turn: held sideways the other way, the roll comes out the same
  expect(tiltOf(90, 0, -90).roll).toBe(tiltOf(90, 0, 270).roll);
});
