import { expect, it } from "vitest";
import { coreBox, visibleBox } from "./geometry";

it("leaves a thin cable out of where the item is", () => {
  const width = 100, height = 50;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const fill = (x0: number, x1: number, y0: number, y1: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba[(y * width + x) * 4 + 3] = 255;
  };
  fill(20, 70, 10, 40); // the laptop
  fill(70, 100, 30, 31); // a 1 px cable to the right edge
  expect(visibleBox(rgba, { width, height })!.width).toBeCloseTo(0.8);
  const core = coreBox(rgba, { width, height })!;
  expect(core.x).toBeGreaterThanOrEqual(0.2);
  expect(core.x + core.width).toBeLessThanOrEqual(0.7);
  expect(core.width).toBeGreaterThan(0.35);
});

it("is undefined when nothing is visible", () => {
  expect(coreBox(new Uint8ClampedArray(4 * 4 * 4), { width: 4, height: 4 })).toBeUndefined();
});
