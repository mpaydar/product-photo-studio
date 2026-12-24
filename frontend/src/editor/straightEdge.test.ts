import { describe, expect, it } from "vitest";
import { clipPolygon, lineOf, readEdge, sideOf, type Edge } from "./straightEdge";

const size = { width: 1000, height: 500 };
const across: Edge = [0, 0.5, 1, 0.5];

/** Inside a convex polygon (any winding). */
const inside = (poly: [number, number][], x: number, y: number) => {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const c = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (c === 0) continue;
    if (sign === 0) sign = c;
    else if (c !== sign) return false;
  }
  return true;
};
/** Fractions of the photo to the renderer's photo space. */
const px = (x: number, y: number): [number, number] => [(x - 0.5) * size.width, (y - 0.5) * size.height];

describe("Straight edge geometry", () => {
  it("tells the two sides apart, and the line itself", () => {
    expect(sideOf(across, 0.3, 0.2, size)).toBe(-1);
    expect(sideOf(across, 0.3, 0.8, size)).toBe(1);
    expect(sideOf(across, 0.3, 0.5, size)).toBe(0);
  });
  it("the line goes on past its ends: a point beyond them is still on a side", () => {
    const short: Edge = [0.4, 0.5, 0.6, 0.5];
    expect(sideOf(short, -0.5, 0.6, size)).toBe(1);
  });
  it("the clip keeps the stroke's own side, and only it", () => {
    const poly = clipPolygon(across, [0.3, 0.2], size)!;
    expect(inside(poly, ...px(0.9, 0.1))).toBe(true);
    expect(inside(poly, ...px(0.1, 0.49))).toBe(true);
    expect(inside(poly, ...px(0.5, 0.51))).toBe(false);
    expect(inside(poly, ...px(0.5, 0.9))).toBe(false);
    // Beyond the photo too: a fat brush at the edge can't reach round the line's end
    expect(inside(poly, ...px(-3, 0.4))).toBe(true);
    expect(inside(poly, ...px(-3, 0.6))).toBe(false);
  });
  it("a slanted edge, from either end, clips the same", () => {
    const slant: Edge = [0.2, 0.1, 0.8, 0.9];
    const flipped: Edge = [0.8, 0.9, 0.2, 0.1];
    for (const e of [slant, flipped]) {
      const poly = clipPolygon(e, [0.8, 0.2], size)!;
      expect(inside(poly, ...px(0.9, 0.1))).toBe(true);
      expect(inside(poly, ...px(0.2, 0.9))).toBe(false);
    }
  });
  it("nothing to clip: no edge, or a stroke that starts on the line", () => {
    expect(clipPolygon(undefined, [0.3, 0.2], size)).toBeUndefined();
    expect(clipPolygon(across, [0.3, 0.5], size)).toBeUndefined();
  });
  it("reads only an edge that can clip", () => {
    expect(readEdge([0.1, 0.2, 0.3, 0.4])).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(readEdge([0.123456, 0.2, 0.3, 0.4])![0]).toBe(0.1235);
    expect(readEdge([0.1, 0.2, 0.1, 0.2])).toBeUndefined();
    expect(readEdge([0.1, 0.2, 0.3])).toBeUndefined();
    expect(readEdge([0.1, 0.2, 0.3, NaN])).toBeUndefined();
    expect(readEdge("x")).toBeUndefined();
    expect(readEdge([-3, 0.5, 4, 0.5])).toEqual([-3, 0.5, 4, 0.5]);
    expect(readEdge([-11, 0.5, 4, 0.5])).toBeUndefined();
  });
  it("ready for a label along it: length, angle, middle in pixels", () => {
    const l = lineOf([0, 0, 1, 1], size);
    expect(l.length).toBeCloseTo(Math.hypot(1000, 500));
    expect(l.angle).toBeCloseTo(Math.atan2(500, 1000));
    expect(l.middle).toEqual({ x: 500, y: 250 });
  });
});

describe("strokes with a Straight edge in the saved edit", async () => {
  const { edit, newEditState, readEditState } = await import("./editState");
  const stroke = { mode: "erase" as const, size: 0.05, points: [0.3, 0.2, 0.6, 0.7] };
  it("a stroke with an edge makes it version 4, and it stays 4", () => {
    const s = edit(newEditState(1), { brush: [{ ...stroke, edge: [0, 0.5, 1, 0.5] }] });
    expect(s.version).toBe(4);
    expect(s.brush[0].edge).toEqual([0, 0.5, 1, 0.5]);
    expect(s.covers).toEqual([]);
    expect(edit(s, { brush: [] }).version).toBe(4);
  });
  it("a stroke without one is as before", () => {
    const s = edit(newEditState(1), { brush: [stroke] });
    expect(s.version).toBe(1);
    expect("edge" in s.brush[0]).toBe(false);
  });
  it("an older app's reader would refuse version 5; this one reads 4", () => {
    expect(() => readEditState({ version: 5 })).toThrow();
    expect(readEditState({ version: 4 }).version).toBe(4);
  });
});
