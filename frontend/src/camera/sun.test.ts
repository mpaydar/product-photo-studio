import { describe, expect, it } from "vitest";
import { CAMERA_BOX, gripAt, LEAST, type Box } from "./box";
import { chipAt, dragDoes, inside, sunAt, type Place } from "./sun";

// The picture on an iPhone upright and sideways, and on the smallest one
const SIZES = [{ width: 390, height: 520 }, { width: 440, height: 586 }, { width: 375, height: 420 }, { width: 400, height: 300 }, { width: 347, height: 260 }];
const BOXES: Box[] = [CAMERA_BOX, { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: LEAST, h: LEAST }, { x: 0.75, y: 0.75, w: LEAST, h: LEAST }, { x: 0.4, y: 0.35, w: LEAST, h: LEAST }, { x: 0, y: 0.1, w: 0.4, h: 0.5 }, { x: 0.02, y: 0.6, w: 0.96, h: 0.38 }];
const within = (p: Place, s: { width: number; height: number }) => p.x >= 0 && p.y >= 0 && p.x + p.width <= s.width && p.y + p.height <= s.height;
/** Places of `p` where a finger would otherwise hold a corner of the box. */
const corners = (p: Place, box: Box, s: { width: number; height: number }) => {
  let n = 0;
  for (let x = p.x + 1; x < p.x + p.width; x += 3) for (let y = p.y + 1; y < p.y + p.height; y += 3) {
    const g = gripAt(x, y, box, s);
    if (g && (g.left || g.right) && (g.top || g.bottom)) n++;
  }
  return n;
};

/** Over one of the box's drawn corner marks (Guides: 28 px each way, 2 px of line around it). */
const onMark = (p: Place, box: Box, s: { width: number; height: number }) => [0, 1].some((i) => [0, 1].some((j) => {
  const x = (box.x + i * box.w) * s.width, y = (box.y + j * box.h) * s.height, x0 = i ? x - 28 : x, y0 = j ? y - 28 : y;
  return p.x < x0 + 30 && p.x + p.width > x0 - 2 && p.y < y0 + 30 && p.y + p.height > y0 - 2;
}));

describe("a drag on the camera's picture", () => {
  const up = { dx: 2, dy: -40 };
  it("in the box always moves the box, also while the tapped point shows", () => {
    expect(dragDoes({ ...up, box: true, grip: { move: true }, sun: false, shows: true })).toBe("box");
    expect(dragDoes({ ...up, box: true, grip: { left: true, top: true }, sun: false, shows: true })).toBe("box");
  });
  it("from the sun changes the brightness, up or down only; sideways nothing", () => {
    expect(dragDoes({ ...up, box: true, grip: { move: true }, sun: true, shows: true })).toBe("light");
    expect(dragDoes({ dx: 40, dy: 2, box: true, grip: { move: true }, sun: true, shows: true })).toBe("none");
  });
  it("beside the box does nothing", () => {
    expect(dragDoes({ ...up, box: true, grip: undefined, sun: false, shows: true })).toBe("none");
  });
  it("without a box as before: the brightness after a tap, else nothing", () => {
    expect(dragDoes({ ...up, box: false, sun: false, shows: true })).toBe("light");
    expect(dragDoes({ ...up, box: false, sun: false, shows: false })).toBe("none");
    expect(dragDoes({ dx: 40, dy: 2, box: false, sun: false, shows: true })).toBe("none");
  });
  it("isn't one yet within a finger's wobble", () => {
    expect(dragDoes({ dx: 3, dy: -4, box: true, grip: { move: true }, sun: false, shows: true })).toBeUndefined();
    expect(dragDoes({ dx: 3, dy: -4, box: true, sun: true, shows: true })).toBeUndefined();
  });
});

describe("the sun beside the tapped point", () => {
  it("right of the point, left of it near the right edge", () => {
    const s = SIZES[0], at = (x: number) => sunAt({ x, y: 0.5 }, s, undefined)!;
    expect(at(0.3).x).toBeGreaterThan(0.3 * s.width + 36);
    expect(at(0.95).x + at(0.95).width).toBeLessThan(0.95 * s.width - 36 + 1);
  });
  it("44 px or more, all on the picture, and never on a corner of the box, wherever the tap was", () => {
    for (const s of SIZES) for (const box of BOXES) for (let x = 0; x <= 1; x += 0.05) for (let y = 0; y <= 1; y += 0.05) {
      const sun = sunAt({ x, y }, s, box)!, what = JSON.stringify([s, box, x, y, sun]);
      expect(Math.min(sun.width, sun.height), what).toBeGreaterThanOrEqual(44);
      expect(within(sun, s), what).toBe(true);
      expect(corners(sun, box, s), what).toBe(0);
    }
  });
});

it("no sun on a picture too small for it, as for a moment while the layout changes", () => {
  for (const [width, height] of [[0, 0], [120, 90], [60, 400], [400, 40]]) for (const box of [undefined, CAMERA_BOX]) for (const x of [0, 0.5, 1]) {
    const sun = sunAt({ x, y: 0.5 }, { width, height }, box);
    expect(x === 0.5 ? sun === undefined : !sun || within(sun, { width, height }), JSON.stringify([width, height, x, sun])).toBe(true);
    expect(() => chipAt({ width, height }, box, false)).not.toThrow();
  }
});

describe("the brightness that stays in the corner", () => {
  it("44 px or more, on the picture, never on a corner of the box, at the top or the bottom", () => {
    for (const s of SIZES) for (const box of [undefined, ...BOXES]) for (const low of [false, true]) {
      const chip = chipAt(s, box, low), what = JSON.stringify([s, box, low, chip]);
      expect(Math.min(chip.width, chip.height), what).toBeGreaterThanOrEqual(44);
      expect(within(chip, s), what).toBe(true);
      if (box) expect(corners(chip, box, s), what).toBe(0);
      if (box) expect(onMark(chip, box, s), what).toBe(false);
      expect(low ? chip.y > s.height / 2 : chip.y < s.height / 2, what).toBe(true);
    }
  });
});

it("inside: the edges count", () => {
  const p = { x: 10, y: 10, width: 44, height: 44 };
  expect([inside(p, 10, 54), inside(p, 9, 20), inside(p, 20, 55)]).toEqual([true, false, false]);
});
