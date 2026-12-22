import { describe, expect, it } from "vitest";
import { dividersOf, footprint, keepInside, MIN_FRAME, moveDivider, moveWithSnap, resizeCorner, turnAt, unturn } from "./handles";

// Big on the left, two stacked on the right, with gaps of 0.02
const layers = [
  { id: "a", frame: { x: 0.02, y: 0.02, width: 0.6, height: 0.96 } },
  { id: "b", frame: { x: 0.64, y: 0.02, width: 0.34, height: 0.47 } },
  { id: "c", frame: { x: 0.64, y: 0.51, width: 0.34, height: 0.47 } },
];

describe("dividers", () => {
  it("finds the gap beside the big frame, shared by both frames on the right", () => {
    const [d] = dividersOf(layers, "a");
    expect(d).toMatchObject({ axis: "x", before: ["a"], after: ["b", "c"] });
    expect(d.at).toBeCloseTo(0.63);
  });

  it("finds both gaps around a frame in the stack", () => {
    const found = dividersOf(layers, "b").map((d) => d.axis).sort();
    expect(found).toEqual(["x", "y"]);
  });

  it("resizes both sides and keeps the gap", () => {
    const [d] = dividersOf(layers, "a");
    const { layers: moved } = moveDivider(layers, d, -0.1);
    const [a, b, c] = moved.map((l) => l.frame);
    expect(a.width).toBeCloseTo(0.5);
    expect(b.x - (a.x + a.width)).toBeCloseTo(0.02);
    expect(b.x + b.width).toBeCloseTo(0.98);
    expect(c.x).toBeCloseTo(b.x);
  });

  it("stops at the smallest frame size", () => {
    const [d] = dividersOf(layers, "a");
    const { layers: moved } = moveDivider(layers, d, 0.9);
    expect(moved[1].frame.width).toBeCloseTo(MIN_FRAME);
  });

  it("snaps at halves and thirds", () => {
    const [d] = dividersOf(layers, "a");
    const { at, snapped } = moveDivider(layers, d, 0.5 - d.at + 0.01, 0.02);
    expect(snapped).toBe(0.5);
    expect(at).toBe(0.5);
  });
});

describe("corners", () => {
  const f = { x: 0.2, y: 0.2, width: 0.4, height: 0.3 };
  it("keeps the opposite corner in place", () => {
    const r = resizeCorner(f, "bottom-right", 0.1, 0.05, { keepShape: false, aspect: 1, min: 0.12 });
    expect(r).toMatchObject({ x: 0.2, y: 0.2 });
    expect(r.width).toBeCloseTo(0.5);
    expect(r.height).toBeCloseTo(0.35);
  });
  it("keeps the shape of a Group item", () => {
    const r = resizeCorner(f, "top-left", -0.1, 0, { keepShape: true, aspect: 1, min: 0.08 });
    expect(r.width / r.height).toBeCloseTo(0.4 / 0.3);
    expect(r.x + r.width).toBeCloseTo(0.6);
    expect(r.y + r.height).toBeCloseTo(0.5);
  });
  it("never goes below the smallest size or outside the picture", () => {
    const small = resizeCorner(f, "bottom-right", -1, -1, { keepShape: false, aspect: 1, min: 0.12 });
    expect(small.width).toBeCloseTo(0.12);
    const big = resizeCorner(f, "bottom-right", 2, 2, { keepShape: false, aspect: 1, min: 0.12 });
    expect(big.x + big.width).toBeLessThanOrEqual(1);
  });
});

describe("moving", () => {
  it("keeps 20% of an item inside", () => {
    const r = keepInside({ x: 1.5, y: -2, width: 0.5, height: 0.5 });
    expect(r.x).toBeCloseTo(0.9);
    expect(r.y).toBeCloseTo(-0.4);
  });
  it("snaps its middle to the picture's middle and shows the guide", () => {
    const { frame, guides } = moveWithSnap({ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, 0.295, 0, [], { width: 0.02, height: 0.02 });
    expect(frame.x + frame.width / 2).toBeCloseTo(0.5);
    expect(guides).toContainEqual({ axis: "x", at: 0.5 });
  });
  it("snaps to another item's edge", () => {
    const { frame } = moveWithSnap({ x: 0.1, y: 0.6, width: 0.2, height: 0.2 }, 0, -0.015, [{ x: 0.5, y: 0.4, width: 0.2, height: 0.2 }], { width: 0.02, height: 0.02 });
    expect(frame.y).toBeCloseTo(0.6);
  });
});

describe("turned items", () => {
  const f = { x: 0.4, y: 0.45, width: 0.2, height: 0.1 };
  it("a quarter turn swaps the footprint's sides", () => {
    const b = footprint(f, 90, 1);
    expect(b.width).toBeCloseTo(0.1);
    expect(b.height).toBeCloseTo(0.2);
    expect(b.x + b.width / 2).toBeCloseTo(0.5);
  });
  it("finds a tap on the turned item in its own box", () => {
    // 90 clockwise, y pointing down: the item's right side turns to below the centre
    const q = unturn({ x: 0.5, y: 0.58 }, f, 90, 1);
    expect(q.x).toBeCloseTo(0.58);
    expect(q.y).toBeCloseTo(0.5);
  });
  it("snaps to straight angles, and to 15 degrees when fine", () => {
    expect(turnAt({ x: 0.53, y: 0 }, f, 1)).toBe(0);
    expect(turnAt({ x: 0.9, y: 0.52 }, f, 1)).toBe(90);
    expect(turnAt({ x: 0.7, y: 0.3 }, f, 1, { fine: true }) % 15).toBe(0);
  });
  it("keeps 20% of a turned footprint inside", () => {
    const r = keepInside({ x: 1.2, y: 0.45, width: 0.2, height: 0.1 }, 90, 1);
    const b = footprint(r, 90, 1);
    expect(b.x).toBeCloseTo(1 - 0.2 * b.width);
  });
});
