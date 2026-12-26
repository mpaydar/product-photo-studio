import { describe, expect, it } from "vitest";
import { boxFromShown, boxOnShown, dragBox, readBox, START_BOX, type ItemBox } from "./itemBox";

const box: ItemBox = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
const close = (a: object, b: object) => {
  for (const [k, v] of Object.entries(b)) expect((a as Record<string, number>)[k], k).toBeCloseTo(v as number, 9);
};

describe("the box on the photo as shown", () => {
  it("is the same place on a photo that isn't turned", () => {
    close(boxOnShown(box, { rotate: 0, flip: false }), { x: 0.1, y: 0.2, width: 0.5, height: 0.3 });
  });
  it("turns with the photo: a quarter to the right puts the photo's left side on top", () => {
    close(boxOnShown(box, { rotate: 90, flip: false }), { x: 0.5, y: 0.1, width: 0.3, height: 0.5 });
  });
  it("comes back to the same box from every turn, mirrored or not", () => {
    for (const rotate of [0, 90, 180, 270] as const) for (const flip of [false, true]) {
      close(boxFromShown(boxOnShown(box, { rotate, flip }), { rotate, flip }), box);
    }
  });
});

describe("dragging", () => {
  const plain = { rotate: 0, flip: false } as const;
  it("moves it whole, and stops at the photo's edge without shrinking", () => {
    close(dragBox(box, null, 0.1, -0.1, plain), { x: 0.2, y: 0.1, w: 0.5, h: 0.3 });
    close(dragBox(box, null, 5, 5, plain), { x: 0.5, y: 0.7, w: 0.5, h: 0.3 });
  });
  it("a corner pulls its two sides; the opposite corner stays", () => {
    close(dragBox(box, { x: 1, y: 1 }, 0.1, 0.2, plain), { x: 0.1, y: 0.2, w: 0.6, h: 0.5 });
    close(dragBox(box, { x: -1, y: -1 }, -5, -5, plain), { x: 0, y: 0, w: 0.6, h: 0.5 });
  });
  it("follows the finger on a mirrored photo", () => {
    const mirrored = { rotate: 0, flip: true } as const;
    const right = boxOnShown(dragBox(box, null, 0.1, 0, mirrored), mirrored);
    expect(right.x).toBeCloseTo(boxOnShown(box, mirrored).x + 0.1, 9);
  });
  it("never leaves the photo by a rounding error, which the server would refuse", () => {
    for (const rotate of [0, 90, 180, 270] as const) {
      const b = dragBox({ x: 0.1, y: 0.7, w: 0.2, h: 0.1 }, { x: 1, y: 1 }, 5, 5, { rotate, flip: true });
      expect(Math.min(b.x, b.y)).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1);
      expect(b.y + b.h).toBeLessThanOrEqual(1);
    }
  });
});

describe("a box from the server", () => {
  it("is taken when it's four numbers inside the photo", () => {
    expect(readBox({ x: 0.1, y: 0.2, w: 0.5, h: 0.3 })).toEqual(box);
  });
  it("anything else is no box: the whole photo, as before", () => {
    for (const bad of [null, undefined, 3, {}, [0, 0, 1, 1], { ...box, w: 0 }, { ...box, x: 0.9 }, { ...box, y: -0.1 }, { ...box, h: NaN }, { ...box, w: "0.5" }]) {
      expect(readBox(bad)).toBeNull();
    }
  });
  it("the starting box is a good one", () => {
    expect(readBox(START_BOX)).toEqual(START_BOX);
  });
});
