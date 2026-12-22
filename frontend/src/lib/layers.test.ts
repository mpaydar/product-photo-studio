import { describe, expect, it } from "vitest";
import { createLayer, resizeLayer, toApiLayer } from "./layers";

const canvas = { w: 1600, h: 1600 };
const image = { w: 1000, h: 1000 };

describe("createLayer", () => {
  it("centers the first layer and offsets later ones", () => {
    const base = { imageId: "a", filename: "a.png", canvas, image, fraction: 0.5 };
    expect(createLayer({ ...base, index: 0 })).toMatchObject({ x: 400, y: 400, width: 800, height: 800 });
    expect(createLayer({ ...base, index: 2 })).toMatchObject({ x: 520, y: 520 });
  });

  it("keeps the proportions of wide and tall images", () => {
    const base = { imageId: "a", filename: "a.png", canvas, fraction: 0.5, index: 0 };
    expect(createLayer({ ...base, image: { w: 1200, h: 600 } })).toMatchObject({ x: 400, y: 600, width: 800, height: 400 });
    expect(createLayer({ ...base, image: { w: 600, h: 1200 } })).toMatchObject({ x: 600, y: 400, width: 400, height: 800 });
  });

  it("gives uploaded layers a depth, so the compose request has real sizes", () => {
    // Regression: a missing zDepth made every number NaN, which JSON sends as null.
    const layer = createLayer({ imageId: "a", filename: "a.png", canvas, image, fraction: 0.4, index: 0 });
    expect(JSON.parse(JSON.stringify(toApiLayer(layer)))).toEqual({
      image_id: "a",
      x: 480,
      y: 480,
      width: 640,
      height: 640,
    });
  });
});

describe("toApiLayer", () => {
  const layer = { ...createLayer({ imageId: "a", filename: "a.png", canvas, image, fraction: 0.5, index: 0 }) };

  it("scales around the center when depth changes", () => {
    expect(toApiLayer({ ...layer, zDepth: 100 })).toMatchObject({ x: 320, y: 320, width: 960, height: 960 });
    expect(toApiLayer({ ...layer, zDepth: -100 })).toMatchObject({ x: 480, y: 480, width: 640, height: 640 });
  });

  it("passes the image version through", () => {
    expect(toApiLayer({ ...layer, version: "nobg" }).version).toBe("nobg");
  });
});

describe("resizeLayer", () => {
  it("adjusts the other side to keep proportions", () => {
    const wide = createLayer({ imageId: "a", filename: "a.png", canvas, image: { w: 1200, h: 600 }, fraction: 0.5, index: 0 });
    expect(resizeLayer(wide, "width", 400)).toMatchObject({ width: 400, height: 200 });
    expect(resizeLayer(wide, "height", 100)).toMatchObject({ width: 200, height: 100 });
  });
});
