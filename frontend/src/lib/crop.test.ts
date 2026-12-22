import { expect, it } from "vitest";
import { fitCropToRatio } from "./crop";

const start = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

it.each([
  [1200, 600, 1],
  [600, 1200, 1],
  [1200, 600, 3 / 4],
  [600, 1200, 16 / 9],
])("gives the real pixel ratio on a %ix%i image", (w, h, ratio) => {
  const c = fitCropToRatio(start, ratio, { w, h });
  expect((c.w * w) / (c.h * h)).toBeCloseTo(ratio);
  expect(c.x).toBeGreaterThanOrEqual(0);
  expect(c.y).toBeGreaterThanOrEqual(0);
  expect(c.x + c.w).toBeLessThanOrEqual(1);
  expect(c.y + c.h).toBeLessThanOrEqual(1);
});

it("leaves a free crop alone", () => {
  expect(fitCropToRatio(start, null, { w: 1200, h: 600 })).toEqual(start);
});
