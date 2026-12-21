import { describe, expect, it } from "vitest";
import { edit, newEditState, readEditState } from "./editState";
import { adjustTable, gradientLine, outputSize, placeSubject, visibleBox, wrapText } from "./geometry";
import renderCases from "./renderCases.json";

describe("output size", () => {
  it("is the cropped size, scaled down above 5000 pixels", () => {
    const half = edit(newEditState(), { crop: { x: 0, y: 0, width: 0.5, height: 1 } });
    expect(outputSize(half, { width: 1000, height: 800 })).toEqual({ width: 500, height: 800 });
    expect(outputSize(newEditState(), { width: 10_000, height: 5000 })).toEqual({ width: 5000, height: 2500 });
  });

  it("matches every shared render case", () => {
    for (const c of renderCases.cases) {
      const { width, height } = outputSize(readEditState(c.state), c.photo);
      expect([width, height], c.name).toEqual(c.size);
    }
  });
});

it("gives products of different sizes the same place when fitted", () => {
  const state = edit(newEditState(1), { subject: { mode: "fit", padding: 0.1 } });
  const out = { width: 1000, height: 1000 };
  for (const box of [
    { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
    { x: 0.3, y: 0.05, width: 0.6, height: 0.6 },
  ]) {
    const place = placeSubject(state, { width: 500, height: 500 }, out, box);
    expect(place.x + box.x * place.width).toBeCloseTo(100);
    expect(place.y + box.y * place.height).toBeCloseTo(100);
    expect(box.width * place.width).toBeCloseTo(800);
  }
});

it("finds the visible product and ignores faint traces", () => {
  const rgba = new Uint8ClampedArray(4 * 4 * 4);
  rgba[3] = 20;
  rgba[(1 * 4 + 1) * 4 + 3] = 21;
  rgba[(2 * 4 + 2) * 4 + 3] = 255;
  expect(visibleBox(rgba, { width: 4, height: 4 })).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
  expect(visibleBox(new Uint8ClampedArray(16), { width: 2, height: 2 })).toBeUndefined();
});

it("runs gradients like CSS", () => {
  const up = gradientLine(0, { width: 300, height: 100 });
  expect([up.x0, up.y0, up.x1, up.y1].map(Math.round)).toEqual([150, 100, 150, 0]);
});

describe("brightness and contrast", () => {
  it("changes nothing at 0, and brightness keeps black and white", () => {
    expect([...adjustTable({ brightness: 0, contrast: 0 })]).toEqual(Array.from({ length: 256 }, (_, i) => i));
    for (const brightness of [-1, 1]) {
      const table = adjustTable({ brightness, contrast: 0 });
      expect([table[0], table[255]]).toEqual([0, 255]);
    }
  });

  it("follows the documented formula", () => {
    expect(adjustTable({ brightness: 1, contrast: 0 })[64]).toBe(128);
    expect(adjustTable({ brightness: 0, contrast: 1 })[50]).toBe(0);
    expect(adjustTable({ brightness: 0, contrast: 1 })[200]).toBe(255);
  });
});

it("wraps text at spaces and keeps typed line breaks", () => {
  const wrap = (text: string) => wrapText(text, 10, (line) => line.length);
  expect(wrap("Big winter sale")).toEqual(["Big winter", "sale"]);
  expect(wrap("One\n\nTwo")).toEqual(["One", "", "Two"]);
  expect(wrap("Extraordinarily big")).toEqual(["Extraordinarily", "big"]);
});
