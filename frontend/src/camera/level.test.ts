import { expect, it } from "vitest";
import type { Angle } from "../items/shots";
import { bubbleOf, downOf, levelOf, screenAngle, tiltFrom, tiltOf, toward, type Down } from "./level";
import { viewOf } from "./views";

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
  // Turned a quarter to the left, its left side is down and the screen has turned 90: level. To the right: 270
  expect(tiltFrom({ x: -1, y: 0, z: 0 }, 90)).toEqual({ pitch: 0, roll: 0 });
  expect(tiltFrom({ x: 1, y: 0, z: 0 }, 270)).toEqual({ pitch: 0, roll: 0 });
  expect(tiltFrom({ x: 1, y: 0, z: 0 }, -90)).toEqual({ pitch: 0, roll: 0 });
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

it("a phone on its side with its rotation locked isn't level: the photo would be saved on its side", () => {
  expect(levelOf({ pitch: 0, roll: 90 }, "front").tip).toBe("Turn the phone left to level it");
});

it("switches between upright and looking down without going back and forth", () => {
  const up = levelOf({ pitch: 69, roll: 0 });
  expect(up.bubble).toBeUndefined();
  const down = levelOf({ pitch: 70, roll: 40 }, undefined, up);
  expect(down).toMatchObject({ straight: true, tilt: { pitch: 70, roll: 0 } });
  // A hand wobbling 2 degrees around either border switches once, not back
  let at = up;
  let turns = 0;
  for (const pitch of [68, 70, 72, 70, 68, 71, 69, 67, 70]) {
    const next = levelOf({ pitch, roll: 0 }, undefined, at);
    if (!next.bubble !== !at.bubble) turns++;
    at = next;
  }
  expect(turns).toBe(1);
  expect(levelOf({ pitch: 64, roll: 0 }, undefined, down).bubble).toBeUndefined();
  expect(levelOf({ pitch: -80, roll: 0 }).bubble).toBeUndefined(); // the camera points at the ceiling
});

it("green within 3 degrees straight on and straight down, 5 at 45", () => {
  const green = (pitch: number, view: "front" | "top" | "three-quarter") => levelOf({ pitch, roll: 0 }, view).atAngle;
  expect([green(3, "front"), green(3.1, "front"), green(87, "top"), green(86.9, "top")]).toEqual([true, false, true, false]);
  expect([green(40, "three-quarter"), green(50, "three-quarter"), green(39, "three-quarter"), green(51, "three-quarter")]).toEqual([true, true, false, false]);
});

it("a front photo is straight on, ahead or straight down at an item that lies flat", () => {
  expect(levelOf({ pitch: 0, roll: 0 }, "front")).toMatchObject({ target: 0, atAngle: true });
  expect(levelOf({ pitch: 89, roll: 130 }, "front")).toMatchObject({ target: 90, atAngle: true, straight: true, tip: undefined });
  expect(levelOf({ pitch: 80, roll: 0 }, "front").tip).toBe("Hold the phone flat, camera straight down");
  // Being green at one doesn't widen the other
  const ahead = levelOf({ pitch: 0, roll: 0 }, "front");
  expect(levelOf({ pitch: 86.5, roll: 0 }, "front", ahead).atAngle).toBe(false);
});

it("the bubble goes to the side that's too high, in every direction", () => {
  expect(bubbleOf(tiltOf(0, 0))).toEqual({ x: 0, y: 0 });
  expect(bubbleOf(tiltOf(10, 0))).toEqual({ x: 0, y: -10 }); // the top is raised
  expect(bubbleOf(tiltOf(-10, 0))).toEqual({ x: 0, y: 10 });
  expect(bubbleOf(tiltOf(0, 10))).toEqual({ x: -10, y: 0 }); // turned right side down: the left is raised
  expect(bubbleOf(tiltOf(0, -10))).toEqual({ x: 10, y: 0 });
  expect(bubbleOf(tiltOf(0, 50)).x).toBe(-15); // never out of sight
});

it("smoothing is calm, quick, arrives, and doesn't depend on how often readings come", () => {
  const go = (from: Down, to: Down, ms: number, every: number) => { let d = from; for (let t = 0; t < ms; t += every) d = toward(d, to, every); return d; };
  // A tremor of 1 degree, 10 a second, shows as under a quarter of a degree
  let d = downOf(90, 0);
  let most = 0;
  for (let t = 0; t < 2000; t += 16) { d = toward(d, downOf(90 + Math.sin((t / 1000) * 2 * Math.PI * 10), 0), 16); if (t > 500) most = Math.max(most, Math.abs(tiltFrom(d).pitch)); }
  expect(most).toBeLessThan(0.25);
  // From upright to 45 degrees: nearly there in 0.3 s, exactly there within a second
  expect(tiltFrom(go(downOf(90, 0), downOf(45, 0), 300, 16)).pitch).toBeGreaterThan(41);
  expect(go(downOf(90, 0), downOf(45, 0), 1000, 16)).toEqual(downOf(45, 0));
  expect(Math.abs(tiltFrom(go(downOf(90, 0), downOf(45, 0), 192, 16)).pitch - tiltFrom(go(downOf(90, 0), downOf(45, 0), 192, 64)).pitch)).toBeLessThan(1.5);
  // Upside down, from one side of 180 to the other: it stays by 180, never by 0
  expect(Math.abs(tiltFrom(toward(tiltDown(179), tiltDown(-179), 50)).roll)).toBeGreaterThan(178);
});
const tiltDown = (roll: number): Down => ({ x: Math.sin((roll * Math.PI) / 180), y: -Math.cos((roll * Math.PI) / 180), z: 0 });

it("each guided angle has its view; a close-up and a lit screen go where they must", () => {
  const all: Angle[] = ["front", "back", "side", "under", "top", "together", "closeup", "screen"];
  expect(all.map((a) => viewOf(a))).toEqual(["front", "front", "front", "top", "top", "three-quarter", undefined, undefined]);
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

it("a photo from the start page is judged by how the phone is held", () => {
  const free = (pitch: number, was?: ReturnType<typeof levelOf>) => levelOf({ pitch, roll: 0 }, "free", was);
  expect([0, 15, 30, 68, 85].map((p) => [free(p).target, free(p).atAngle])).toEqual([[0, true], [0, false], [undefined, true], [undefined, true], [90, false]]);
  expect(free(15).tip).toBe("Aim a little higher");
  expect(free(85).tip).toBe("Hold the phone flat, camera straight down");
  expect(free(88)).toMatchObject({ target: 90, atAngle: true });
  // The bands: once straight down, until 65; once straight on, until 25
  expect([free(68, free(85)).target, free(64, free(85)).target]).toEqual([90, undefined]);
  expect([free(24, free(15)).target, free(26, free(15)).target, free(24).target]).toEqual([0, undefined, undefined]);
});

it("a close-up or a lit screen still has no target, however the phone is held", () => {
  expect([0, 15, 85].map((pitch) => levelOf({ pitch, roll: 0 }))).toEqual([0, 15, 85].map(() => expect.objectContaining({ target: undefined, atAngle: true })));
});
