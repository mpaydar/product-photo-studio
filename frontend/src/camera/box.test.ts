import { expect, it } from "vitest";
import { appendBox, boxFor, CAMERA_BOX, FILL, gripAt, keepBox, LEAST, measuresBox, metaOfBox, pulled, turnedBox } from "./box";
import { takenWith } from "./iphone/shotResult";
import { look, shotChecks } from "./shotChecks";

/** A drawn frame, upright as the phone's: a light table with a dark textured item from x0,y0 to x1,y1 (0 to 1). */
function frame([x0, y0, x1, y1]: number[]) {
  const w = 240, h = 320, data = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const inside = c >= x0 * w && c < x1 * w && r >= y0 * h && r < y1 * h;
    const i = (r * w + c) * 4;
    data[i] = data[i + 1] = data[i + 2] = inside ? 40 + ((r + c) % 2) * 40 : 200;
    data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}
const off = (item: number[], box?: typeof CAMERA_BOX) => shotChecks(() => 0, () => box, true).map((c) => c.run(frame(item))).filter((a) => !a.ok).map((a) => a.id);

it("the box is the frame as drawn, in the middle of the photo", () => {
  expect(CAMERA_BOX).toEqual({ x: 0.11, y: 0.11, w: FILL, h: FILL });
});

it("an item inside the box is fine; one on any of its lines is told before the photo", () => {
  expect(off([0.2, 0.3, 0.8, 0.7], CAMERA_BOX)).toEqual([]);
  expect(off([0.05, 0.3, 0.8, 0.7], CAMERA_BOX)).toEqual(["box"]);
  expect(off([0.2, 0.05, 0.8, 0.7], CAMERA_BOX)).toEqual(["box"]);
  expect(off([0.2, 0.3, 0.95, 0.7], CAMERA_BOX)).toEqual(["box"]);
  expect(off([0.2, 0.3, 0.8, 0.95], CAMERA_BOX)).toEqual(["box"]);
});

it("with the whole photo there is no box to touch, and a camera without one has no such check", () => {
  expect(off([0.05, 0.3, 0.8, 0.7])).toEqual([]);
  expect(shotChecks().some((c) => c.id === "box")).toBe(false);
});

it("goes with an upload only when there is one", () => {
  const none = new FormData(), one = new FormData();
  appendBox(none, undefined);
  appendBox(one, CAMERA_BOX);
  expect([...none.keys()]).toEqual([]);
  expect(JSON.parse(one.get("box") as string)).toEqual(CAMERA_BOX);
});

const SIZE = { width: 390, height: 520 };
const at = (x: number, y: number) => gripAt(x * SIZE.width, y * SIZE.height, CAMERA_BOX, SIZE);

it("a finger holds a corner, the middle of a side, or the box from inside; elsewhere nothing", () => {
  expect(at(0.12, 0.1)).toMatchObject({ left: true, top: true, right: false, bottom: false });
  expect(at(0.89, 0.89)).toMatchObject({ right: true, bottom: true });
  expect(at(0.11, 0.5)).toEqual({ left: true });
  expect(at(0.5, 0.88)).toEqual({ bottom: true });
  expect(at(0.5, 0.5)).toEqual({ move: true });
  // Near a side but not in its middle: the exposure's or the box's own move, never that side
  expect(at(0.13, 0.25)).toEqual({ move: true });
  expect(at(0.5, 0.02)).toBeUndefined();
});

it("a pull keeps the other sides where they are, inside the photo and never too small", () => {
  expect(pulled(CAMERA_BOX, { left: true, top: true }, 0.2, 0.1)).toEqual({ x: 0.31, y: 0.21, w: 0.58, h: 0.68 });
  expect(pulled(CAMERA_BOX, { right: true }, 5, 5)).toEqual({ x: 0.11, y: 0.11, w: 0.89, h: 0.78 });
  expect(pulled(CAMERA_BOX, { bottom: true }, 0, -5)).toEqual({ x: 0.11, y: 0.11, w: 0.78, h: LEAST });
  expect(pulled(CAMERA_BOX, { move: true }, -5, 0.05)).toEqual({ x: 0, y: 0.16, w: 0.78, h: 0.78 });
});

it("turning the phone keeps the box on the same thing, and back again", () => {
  const box = { x: 0.2, y: 0.4, w: 0.4, h: 0.3 }, side = turnedBox(box, 3 / 4, 4 / 3);
  // 0.4 of 3 is 0.3 of 4; 0.3 of 4 is 0.4 of 3
  expect(side.w).toBeCloseTo(0.3, 3);
  expect(side.h).toBeCloseTo(0.4, 3);
  const back = turnedBox(side, 4 / 3, 3 / 4);
  for (const k of ["x", "y", "w", "h"] as const) expect(back[k]).toBeCloseTo(box[k], 2);
});

it("a set box is kept for its item only", () => {
  const box = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 };
  keepBox("laptop", box, 0.75);
  expect(boxFor("laptop")?.box).toEqual(box);
  expect(boxFor("mug")).toBeUndefined();
  expect(boxFor(undefined)).toBeUndefined();
  keepBox("laptop", undefined, 0.75);
  expect(boxFor("laptop")).toBeUndefined();
});

it("the normal box reads exactly as none; one set around a small thing off the middle finds it, and doesn't say Move closer", () => {
  const f = frame([0.25, 0.3, 0.75, 0.7]), { box: _b, ...withBox } = look(f, CAMERA_BOX), { box: _n, ...none } = look(f);
  expect(withBox).toEqual(none);
  const item = [0.12, 0.12, 0.38, 0.36], tips = (box?: typeof CAMERA_BOX) => shotChecks(() => 0, () => box).map((c) => c.run(frame(item))).filter((a) => !a.ok).map((a) => a.id);
  expect(tips({ x: 0.08, y: 0.08, w: 0.34, h: 0.32 })).toEqual([]);
  // A small thing in the middle of the normal box: come closer, or make the box smaller
  const small = frame([0.4, 0.4, 0.62, 0.6]), says = (box?: typeof CAMERA_BOX) => shotChecks(() => 0, () => box).find((c) => c.id === "small")!.run(small).ok;
  expect([says(), says(CAMERA_BOX), says({ x: 0.34, y: 0.34, w: 0.34, h: 0.32 })]).toEqual([false, false, true]);
});

it("LiDAR's distance counts only for a box around the middle, where it measures", () => {
  expect([undefined, CAMERA_BOX, { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }].map(measuresBox)).toEqual([true, true, true]);
  // The middle is in this box, but only at its side: what's measured may be the thing next to the item
  expect([{ x: 0, y: 0.1, w: 0.55, h: 0.78 }, { x: 0.05, y: 0.05, w: 0.3, h: 0.3 }].map(measuresBox)).toEqual([false, false]);
});

it("a photo with the box at the side is never too close by another thing's distance", () => {
  const side = { x: 0, y: 0.1, w: 0.4, h: 0.5 }, meta = { distanceM: 0.1, minFocusM: 0.2 };
  const says = (box?: typeof side) => takenWith([], metaOfBox(box, meta)).fault?.short;
  expect([says(), says(CAMERA_BOX), says(side)]).toEqual(["Too close", "Too close", undefined]);
  expect(metaOfBox(side, meta)).toEqual({ distanceM: undefined, minFocusM: 0.2 });
});
