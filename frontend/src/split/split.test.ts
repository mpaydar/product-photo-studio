import { describe, expect, it } from "vitest";
import { boxFromDrag, clampBox, confirmPayload, dragBox, MIN_SIDE, mergeBoxes, moveBox, nudgeStep, numberFound, readingOrder, resizeBox, type Box } from "./geometry";
import { addBox, canMerge, commit, mergeLabel, mergeSelected, nudge, pick, redo, start, toggle, undo } from "./history";
import { fullView, gestureOwner, pinchView } from "./view";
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

const three = () => start(numberFound([box({ id: "a", x: 500, y: 500 }), box({ id: "b", x: 50, y: 50 }), box({ id: "c", x: 600, y: 50 })]).boxes, 4);

describe("stable numbers", () => {
  it("numbers are given in reading order once, then stay through a move or a delete", () => {
    let r = three();
    const nums = () => Object.fromEntries(r.boxes.map((b) => [b.id, b.num]));
    expect(nums()).toEqual({ b: 1, c: 2, a: 3 });
    // Move "a" far above the others: reading order would change, the numbers must not
    r = commit(r, r.boxes.map((b) => (b.id === "a" ? moveBox(b, 0, -450, img) : b)));
    expect(nums()).toEqual({ b: 1, c: 2, a: 3 });
    r = commit(r, r.boxes.filter((b) => b.id !== "b"));
    expect(nums()).toEqual({ c: 2, a: 3 });
  });
  it("a new box gets the next number and a deleted number is not reused", () => {
    let r = commit(three(), three().boxes.filter((b) => b.id !== "a"));
    r = addBox(r, box({ id: "n1" }));
    expect(r.boxes.find((b) => b.id === "n1")?.num).toBe(4);
  });
  it("the confirm payload still follows reading order", () => {
    const p = confirmPayload([box({ id: "a", x: 500, y: 500, num: 1 }), box({ id: "b", x: 50, y: 50, num: 2 })], img);
    expect(p.boxes[0].x).toBe(50);
  });
});

describe("selection", () => {
  it("a chip or box tap replaces the selection", () => {
    let r = three();
    r = pick(r, "a", false);
    r = pick(r, "b", false);
    expect(r.selected).toEqual(["b"]);
  });
  it("Select several adds and removes", () => {
    let r = pick(pick(three(), "a", true), "b", true);
    expect(r.selected).toEqual(["a", "b"]);
    expect(pick(r, "a", true).selected).toEqual(["b"]);
  });
  it("Add box clears the selection", () => {
    const r = addBox(pick(three(), "a", false), box({ id: "n1" }));
    expect(r.selected).toEqual([]);
  });
  it("Merge needs 2 or more and shows the count", () => {
    let r = pick(three(), "a", false);
    expect(canMerge(r)).toBe(false);
    expect(mergeLabel(1)).toBe("Merge");
    r = pick(pick(r, "b", true), "c", true);
    expect(canMerge(r)).toBe(true);
    expect(mergeLabel(r.selected.length)).toBe("Merge 3 boxes");
    const m = mergeSelected(r, "m", img);
    expect(m.boxes).toHaveLength(1);
    expect(m.boxes[0].num).toBe(4);
    expect(mergeSelected(pick(three(), "a", false), "m", img).boxes).toHaveLength(3);
  });
});

describe("pinch", () => {
  it("two pointers never change a box", () => {
    const orig = box();
    expect(dragBox({ kind: "move", from: { x: 0, y: 0 }, orig }, { x: 300, y: 300 }, 2, img)).toBe(orig);
    expect(dragBox({ kind: "resize", corner: "se", orig }, { x: 900, y: 700 }, 3, img)).toBe(orig);
    expect(dragBox({ kind: "move", from: { x: 0, y: 0 }, orig }, { x: 10, y: 10 }, 1, img)).toMatchObject({ x: 110, y: 110 });
  });
  it("2 or more pointers belong to the view, which zooms and pans", () => {
    expect(gestureOwner(1)).toBe("box");
    expect(gestureOwner(2)).toBe("view");
    const v = pinchView(fullView(img), img, [{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.6 }], [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }]);
    expect(v.width).toBeCloseTo(500);
    expect(v.x).toBeGreaterThanOrEqual(0);
    expect(v.x + v.width).toBeLessThanOrEqual(1000);
  });
});

describe("keyboard nudge", () => {
  it("is 2 screen px, or 10 with Shift, whatever the photo's size", () => {
    expect(nudgeStep(false, 1) * 1).toBe(2);
    expect(nudgeStep(true, 1)).toBe(10);
    // A 4000 px photo shown 400 px wide: 2 screen px is 20 image px
    expect(nudgeStep(false, 0.1) * 0.1).toBeCloseTo(2);
    expect(nudgeStep(true, 0.1) * 0.1).toBeCloseTo(10);
    // A 100 px photo shown 400 px wide
    expect(nudgeStep(false, 4) * 4).toBeCloseTo(2);
  });
  it("a burst of presses is one Undo step; a pause starts a new one", () => {
    let r = three();
    const shift = (x: number) => r.boxes.map((b) => (b.id === "a" ? { ...b, x } : b));
    r = nudge(r, shift(502), 1000);
    r = nudge(r, shift(504), 1500);
    r = nudge(r, shift(506), 2100); // 600 ms after the last press: still the burst
    expect(r.past).toHaveLength(1);
    r = undo(r);
    expect(r.boxes.find((b) => b.id === "a")?.x).toBe(500);
    r = nudge(r, shift(502), 5000);
    r = nudge(r, shift(504), 5700); // over 600 ms gap
    expect(r.past).toHaveLength(2);
  });
});
