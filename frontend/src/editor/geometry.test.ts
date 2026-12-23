import { describe, expect, it } from "vitest";
import { edit, newEditState, readEditState } from "./editState";
import {
  adjustTable, asManual, cropToRatio, gradientLine, mirror, moveCrop, outputSize, outputToPhoto, placeSubject, resizeCrop,
  turnRight, visibleBox, wrapText,
} from "./geometry";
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

it("starts dragging a fitted product from where it is", () => {
  const cropped = { width: 400, height: 300 };
  const out = { width: 1000, height: 800 };
  const fit = edit(newEditState(1), { subject: { mode: "fit", padding: 0.1 } });
  const place = placeSubject(fit, cropped, out, { x: 0.2, y: 0.3, width: 0.3, height: 0.4 });
  const manual = edit(fit, { subject: asManual(place, cropped, out) });
  const again = placeSubject(manual, cropped, out);
  for (const key of ["x", "y", "width", "height"] as const) expect(again[key]).toBeCloseTo(place[key], 1);
});

describe("turning", () => {
  const start = edit(newEditState(1), { crop: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 } });
  const whole = { x: 0, y: 0, width: 1, height: 1 };
  /** The photo point seen in the crop's top left corner */
  const corner = (state: typeof start, x = 0, y = 0) => outputToPhoto({ x, y }, whole, state);

  it("places the item afresh when it turns or mirrors, so a held position can't push it out of the picture", () => {
    // A brush stroke holds the item still as a manual position (the tester's file: scale 1.49, off-centre)
    const held = edit(start, { output: { width: 1600, height: 1600 }, source: { ...start.source, removeBackground: true }, subject: { mode: "manual", x: 0.545, y: 0.468, scale: 1.486 } });
    expect(turnRight(held).subject).toEqual({ mode: "fit", padding: 0.05 });
    expect(mirror(held).subject).toEqual({ mode: "fit", padding: 0.05 });
    // Fitted stays fitted, with its own space
    const fitted = edit(held, { subject: { mode: "fit", padding: 0.12 } });
    expect(turnRight(fitted).subject).toEqual({ mode: "fit", padding: 0.12 });
    // The whole photo at its own size: centred
    const whole = edit(start, { output: null, subject: { mode: "manual", x: 0.3, y: 0.6, scale: 2 } });
    expect(turnRight(whole).subject).toEqual({ mode: "manual", x: 0.5, y: 0.5, scale: 1 });
  });

  it("keeps the same part of the photo in the crop, mirrored or not", () => {
    for (const state of [start, mirror(start)]) {
      const turned = turnRight(state);
      // Clockwise, the bottom left corner becomes the top left one
      expect(corner(turned).x).toBeCloseTo(corner(state, 0, 1).x);
      expect(corner(turned).y).toBeCloseTo(corner(state, 0, 1).y);
      expect(turnRight(turnRight(turnRight(turned)))).toEqual(state);
    }
    expect(corner(mirror(start)).x).toBeCloseTo(corner(start, 1, 0).x);
    expect(mirror(mirror(start))).toEqual(start);
  });
});

describe("crop box", () => {
  const box = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };

  it("moves the dragged side and keeps the opposite one", () => {
    const wider = resizeCrop(box, { x: 1, y: 0 }, 0.1, 0.3);
    expect(wider).toMatchObject({ x: 0.2, y: 0.2, height: 0.4 });
    expect(wider.width).toBeCloseTo(0.5);
    const left = resizeCrop(box, { x: -1, y: -1 }, -9, 9);
    expect(left.x).toBeCloseTo(0);
    expect(left.y + left.height).toBeCloseTo(0.6);
    expect(left.height).toBeCloseTo(0.05);
  });

  it("keeps its shape and stays inside the photo", () => {
    const next = resizeCrop(box, { x: 1, y: 1 }, 5, 0, 2);
    expect(next.width / next.height).toBeCloseTo(2);
    expect(next.x + next.width).toBeLessThanOrEqual(1);
    expect(moveCrop(box, 5, -5)).toMatchObject({ x: 0.6, y: 0 });
    expect(cropToRatio(box, 0.5)).toMatchObject({ width: 0.5, height: 1, y: 0 });
  });
});
