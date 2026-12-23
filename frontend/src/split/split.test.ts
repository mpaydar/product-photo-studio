import { describe, expect, it } from "vitest";
import { boxFromDrag, clampBox, confirmPayload, MIN_SIDE, mergeBoxes, moveBox, readingOrder, resizeBox, type Box } from "./geometry";
import { commit, redo, start, toggle, undo } from "./history";
import { findBoxes, mockApi } from "./api";

const img = { width: 1000, height: 800 };
const box = (o: Partial<Box> = {}): Box => ({ id: "a", x: 100, y: 100, width: 200, height: 150, score: 0.9, ...o });

describe("geometry", () => {
  it("clamps into the image", () => {
    const c = clampBox(box({ x: -50, y: 790, width: 5000, height: 10 }), img);
    expect(c.x).toBe(0);
    expect(c.width).toBe(1000);
    expect(c.y + c.height).toBeLessThanOrEqual(800);
    expect(c.height).toBe(MIN_SIDE);
  });
  it("never gives negative or NaN sizes", () => {
    for (const b of [box({ width: -10, height: -4 }), box({ width: NaN, x: NaN })]) {
      const c = clampBox(b, img);
      expect(c.width).toBeGreaterThanOrEqual(MIN_SIDE);
      expect(c.height).toBeGreaterThanOrEqual(MIN_SIDE);
      expect(Number.isFinite(c.x)).toBe(true);
    }
  });
  it("moves and stops at the edge", () => {
    expect(moveBox(box(), 10, -5, img)).toMatchObject({ x: 110, y: 95 });
    expect(moveBox(box(), 5000, 5000, img)).toMatchObject({ x: 800, y: 650 });
  });
  it("resizes by a corner, keeping the far corner", () => {
    const r = resizeBox(box(), "se", 400, 300, img);
    expect(r).toMatchObject({ x: 100, y: 100, width: 300, height: 200 });
    const n = resizeBox(box(), "nw", 50, 60, img);
    expect(n).toMatchObject({ x: 50, y: 60, width: 250, height: 190 });
  });
  it("doesn't flip or shrink under the minimum when a corner crosses over", () => {
    const r = resizeBox(box(), "se", 10, 10, img);
    expect(r.width).toBe(MIN_SIDE);
    expect(r.height).toBe(MIN_SIDE);
    expect(r.x).toBe(100);
    const l = resizeBox(box(), "nw", 900, 900, img);
    expect(l.width).toBe(MIN_SIDE);
    expect(l.x + l.width).toBe(300);
  });
  it("keeps a resized box inside the image", () => {
    const r = resizeBox(box({ x: 990 - 50, width: 50 }), "se", 5000, 5000, img);
    expect(r.x + r.width).toBeLessThanOrEqual(1000);
    expect(r.y + r.height).toBeLessThanOrEqual(800);
  });
  it("draws a new box in any direction, or none if tiny", () => {
    expect(boxFromDrag("n", { x: 300, y: 300 }, { x: 200, y: 100 }, img)).toMatchObject({ x: 200, y: 100, width: 100, height: 200, score: 1 });
    expect(boxFromDrag("n", { x: 5, y: 5 }, { x: 10, y: 9 }, img)).toBeNull();
    expect(boxFromDrag("n", { x: -100, y: -100 }, { x: 50, y: 50 }, img)).toMatchObject({ x: 0, y: 0, width: 50 });
  });
  it("merge is the union box", () => {
    const m = mergeBoxes("m", [box({ id: "a", x: 100, y: 100, width: 100, height: 100, score: 0.4 }), box({ id: "b", x: 300, y: 250, width: 100, height: 100, score: 0.8, label: "Lamp" })], img);
    expect(m).toMatchObject({ id: "m", x: 100, y: 100, width: 300, height: 250, score: 0.8, label: "Lamp" });
  });
  it("numbers read top to bottom, then left to right", () => {
    const o = readingOrder([box({ id: "c", x: 500, y: 500 }), box({ id: "b", x: 400, y: 100 }), box({ id: "a", x: 50, y: 100 })]);
    expect(o.map((b) => b.id)).toEqual(["a", "b", "c"]);
  });
});

describe("undo and redo", () => {
  it("undoes and redoes each change", () => {
    let r = start([box()]);
    r = commit(r, [box({ x: 150 })]);
    r = commit(r, []);
    expect(r.boxes).toHaveLength(0);
    r = undo(r);
    expect(r.boxes[0].x).toBe(150);
    r = undo(r);
    expect(r.boxes[0].x).toBe(100);
    expect(undo(r)).toBe(r);
    r = redo(r);
    expect(r.boxes[0].x).toBe(150);
  });
  it("a new change clears redo; a no-op adds no step", () => {
    let r = commit(start([box()]), [box({ x: 1 })]);
    r = undo(r);
    r = commit(r, [box({ x: 2 })]);
    expect(r.future).toHaveLength(0);
    expect(commit(r, r.boxes).past).toHaveLength(r.past.length);
  });
  it("drops a selection that no longer exists", () => {
    let r = toggle(start([box(), box({ id: "b" })]), "a", false);
    r = toggle(r, "b", true);
    expect(r.selected).toEqual(["a", "b"]);
    r = commit(r, [box({ id: "b" })]);
    expect(r.selected).toEqual(["b"]);
  });
});

describe("confirm", () => {
  it("sends whole-pixel boxes in reading order, clamped, without scores or ids", () => {
    const p = confirmPayload([box({ id: "z", x: 500.4, y: 400.6, width: 99.5, height: 50 }), box({ id: "y", x: -20, y: 10, width: 100.2, height: 100 })], img);
    expect(p).toEqual({ boxes: [{ x: 0, y: 10, width: 100, height: 100 }, { x: 500, y: 401, width: 100, height: 50 }] });
  });
  it("the mock returns one photo id per box", async () => {
    const api = mockApi();
    const r = await api.confirm("img", confirmPayload([box(), box({ id: "b", x: 500 })], img));
    expect(r.photo_ids).toHaveLength(2);
    expect(api.confirmed).toHaveLength(1);
  });
  it("waits for a pending split", async () => {
    const boxes = await findBoxes(mockApi({ pendingPolls: 2 }), "img", { everyMs: 1 });
    expect(boxes.length).toBeGreaterThan(0);
  });
});
