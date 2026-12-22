import { describe, expect, it } from "vitest";
import { createLayer, toApiLayer } from "./layers";

const canvas = { w: 1600, h: 1600 };

describe("createLayer", () => {
  it("centers the first layer and offsets later ones", () => {
    const base = { imageId: "a", filename: "a.png", canvas, fraction: 0.5 };
    expect(createLayer({ ...base, index: 0 })).toMatchObject({ x: 400, y: 400, width: 800, height: 800 });
    expect(createLayer({ ...base, index: 2 })).toMatchObject({ x: 520, y: 520 });
  });

  it("gives uploaded layers a depth, so the compose request has real sizes", () => {
    // Regression: a missing zDepth made every number NaN, which JSON sends as null.
    const layer = createLayer({ imageId: "a", filename: "a.png", canvas, fraction: 0.4, index: 0 });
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
  const layer = { ...createLayer({ imageId: "a", filename: "a.png", canvas, fraction: 0.5, index: 0 }) };

  it("scales around the center when depth changes", () => {
    expect(toApiLayer({ ...layer, zDepth: 100 })).toMatchObject({ x: 320, y: 320, width: 960, height: 960 });
    expect(toApiLayer({ ...layer, zDepth: -100 })).toMatchObject({ x: 480, y: 480, width: 640, height: 640 });
  });

  it("passes the image version through", () => {
    expect(toApiLayer({ ...layer, version: "nobg" }).version).toBe("nobg");
  });
});
