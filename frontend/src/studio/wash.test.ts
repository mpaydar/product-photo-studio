import { expect, it } from "vitest";
import { washBackground, washFromPixels } from "./wash";

const pixels = (...parts: [number, [number, number, number, number]][]) => {
  const out: number[] = [];
  for (const [n, px] of parts) for (let i = 0; i < n; i++) out.push(...px);
  return new Uint8ClampedArray(out);
};

it("takes the product's saturated colours, the biggest first", () => {
  const wash = washFromPixels(pixels([500, [30, 30, 32, 255]], [300, [200, 40, 40, 255]], [200, [40, 80, 210, 255]]));
  expect(wash.glows).toHaveLength(2);
  expect(wash.glows[0][0]).toBeGreaterThan(150);
  expect(wash.glows[1][2]).toBeGreaterThan(150);
});

it("finds no glow on a grey or black item: the base only", () => {
  const wash = washFromPixels(pixels([600, [20, 20, 22, 255]], [400, [180, 182, 185, 255]]));
  expect(wash.glows).toEqual([]);
  expect(washBackground(wash)).not.toContain("rgb(");
});

it("ignores see-through pixels and a few stray coloured ones", () => {
  expect(washFromPixels(pixels([900, [255, 0, 0, 0]], [100, [30, 30, 30, 255]])).glows).toEqual([]);
  expect(washFromPixels(pixels([990, [30, 30, 30, 255]], [10, [255, 0, 0, 255]])).glows).toEqual([]);
});

it("uses one colour on both sides when there's only one", () => {
  const css = washBackground({ glows: [[200, 40, 40]] });
  expect(css.match(/rgb\(200 40 40/g)).toHaveLength(2);
});
