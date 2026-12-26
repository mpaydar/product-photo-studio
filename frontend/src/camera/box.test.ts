import { expect, it } from "vitest";
import { appendBox, CAMERA_BOX, FILL } from "./box";
import { shotChecks } from "./shotChecks";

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
const off = (item: number[], box?: typeof CAMERA_BOX) => shotChecks(() => 0, () => box).map((c) => c.run(frame(item))).filter((a) => !a.ok).map((a) => a.id);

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
