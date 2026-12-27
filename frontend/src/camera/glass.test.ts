import { expect, it } from "vitest";
import { ANGLE, glassCorners, glassLevel, SLACK, usesGlass, type GlassLevel } from "./glass";
import { shutterGate } from "./shutter";

const at = (pitch: number, roll = 0, was?: GlassLevel) => glassLevel({ pitch, roll }, was);
/** One reading after the other, as a phone sends them. */
const along = (...pitches: number[]) => pitches.reduce<GlassLevel | undefined>((was, p) => at(p, 0, was), undefined)!;
const held = (level: GlassLevel | undefined) => shutterGate("hold", level).held;

it("right is 40, and never outside 35 to 45", () => {
  expect(ANGLE).toBe(40);
  for (const p of [0, 25, 34.9, 45.1, 55, 90]) for (const from of [undefined, at(40)]) expect(held(at(p, 0, from))).toBe(true);
  expect(held(at(40))).toBe(false);
});

it("green comes a degree inside the limits and stays up to them, so it doesn't flicker there", () => {
  expect(at(35.5).atAngle).toBe(false);
  expect(at(36).atAngle).toBe(true);
  expect(along(38, 35).atAngle).toBe(true);
  expect(along(38, 34.9).atAngle).toBe(false);
  expect(along(38, 34.9, 35.5).atAngle).toBe(false);
  expect(along(42, 45).atAngle).toBe(true);
  expect(along(42, 45.1, 44.5).atAngle).toBe(false);
});

it("held sideways-tilted at 40: not right either, with its own word", () => {
  expect(held(at(40, 8))).toBe(true);
  expect(at(40, 8)).toMatchObject({ atAngle: true, straight: false, tip: "Turn left", lean: 0 });
  expect(at(40, -8).tip).toBe("Turn right");
  expect(at(40, 2).straight).toBe(true);
  expect(at(40, 2.5).straight).toBe(false);
  expect(at(40, 2.5, at(40)).straight).toBe(true);
  expect(at(40, 3.1, at(40)).straight).toBe(false);
});

it("one word at a time: the angle first", () => {
  expect(at(25).tip).toBe("Tilt down");
  expect(at(55).tip).toBe("Tilt up");
  expect(at(25, 8).tip).toBe("Tilt down");
  expect(at(40).tip).toBeUndefined();
});

it("the glass leans by what is missing, lies flush when right, and is never nearly flush while wrong", () => {
  expect(at(25).lean).toBeGreaterThan(at(30).lean);
  expect(at(55).lean).toBeCloseTo(-at(25).lean);
  expect(at(40)).toMatchObject({ lean: 0, turn: 0 });
  expect(at(35.5).lean).toBeGreaterThanOrEqual(6);
  expect(at(45.5).lean).toBeLessThanOrEqual(-6);
  // Upright or flat on the table: still a shape, not a line
  expect(at(-30).lean).toBeLessThanOrEqual(60);
  expect(at(90).lean).toBeGreaterThanOrEqual(-60);
});

it("looking nearly straight down there is no sideways: only the lean", () => {
  expect(at(85, 120)).toMatchObject({ turn: 0, tip: "Tilt up" });
});

it("the glass turns against the phone, as the table does in the picture", () => {
  expect(at(40, 8).turn).toBeLessThan(0);
  expect(at(40, -8).turn).toBeGreaterThan(0);
  expect(Math.abs(at(40, 170).turn)).toBeLessThanOrEqual(45);
});

it("a hand's tremor doesn't move the glass; a real move does", () => {
  const still = at(25, 8);
  const shaken = at(25 + SLACK, 8 - SLACK, still);
  expect([shaken.lean, shaken.turn]).toEqual([still.lean, still.turn]);
  // The reading itself stays exact, for the record and the rule
  expect(shaken.tilt).toEqual({ pitch: 25 + SLACK, roll: 8 - SLACK });
  expect(at(28, 8, still).lean).toBeLessThan(still.lean);
});

it("the slack never holds the glass back from being right, nor keeps it right", () => {
  expect(along(30, 36)).toMatchObject({ atAngle: true, lean: 0 });
  expect(along(40, 45.1).lean).toBeLessThan(0);
});

const box = { x: 50, y: 64, w: 340, h: 453 };
it("flush, its corners are the box's", () => {
  expect(glassCorners(box, 0, 0).map(({ x, y }) => [Math.round(x), Math.round(y)])).toEqual([[50, 64], [390, 64], [390, 517], [50, 517]]);
});

it("too flat: the far edge is the lower one; too steep: the upper one", () => {
  const wide = (lean: number) => { const [a, b, c, d] = glassCorners(box, lean, 0); return { top: b.x - a.x, bottom: c.x - d.x }; };
  expect(wide(at(25).lean).top).toBeGreaterThan(wide(at(25).lean).bottom + 50);
  expect(wide(at(55).lean).bottom).toBeGreaterThan(wide(at(55).lean).top + 50);
});

it("only the iPhone app's Take photo has it: no guided shot, no close-up, no blind round, no browser camera", () => {
  const take = { behind: true, multiple: true, blind: false, free: false };
  expect(usesGlass(take)).toBe(true);
  expect(usesGlass({ ...take, multiple: false, view: "front" })).toBe(false);
  expect(usesGlass({ ...take, multiple: false, free: true })).toBe(false);
  expect(usesGlass({ ...take, behind: false })).toBe(false);
  expect(usesGlass({ ...take, blind: true })).toBe(false);
});
