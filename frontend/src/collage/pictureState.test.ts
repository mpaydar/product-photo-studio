import { describe, expect, it } from "vitest";
import { framePixels, readPictureState } from "./pictureState";

describe("collage format", () => {
  it("rounds each frame edge on its own, halves up, so neighbours never leave a gap", () => {
    const out = { width: 101, height: 50 };
    const left = framePixels({ x: 0, y: 0, width: 0.5, height: 1 }, out);
    const right = framePixels({ x: 0.5, y: 0, width: 0.5, height: 1 }, out);
    expect(left).toEqual({ x: 0, y: 0, width: 51, height: 50 });
    expect(right.x).toBe(left.x + left.width);
    expect(right.x + right.width).toBe(101);
  });

  it("repairs a damaged collage instead of breaking", () => {
    const picture = readPictureState({
      layers: [
        { id: "a", photo: { imageId: "p1" }, frame: { x: 0.5, y: 0, width: 2, height: 1 }, edit: { texts: [{ text: "x" }], output: { width: 9, height: 9 } } },
        { id: "a", photo: { imageId: "p2" } },
        { id: "b" },
      ],
    });
    expect(picture.layers).toHaveLength(1);
    expect(picture.layers[0].frame.width).toBe(0.5);
    expect(picture.layers[0].edit).toMatchObject({ texts: [], output: null });
    expect(picture).toMatchObject({ version: 1, kind: "layout", labels: { style: "plain" }, output: { width: 1200, height: 1200 } });
  });

  it("shows a screenshot exactly as it is, but keeps its covers", () => {
    const [layer] = readPictureState({
      layers: [{ id: "s", kind: "screenshot", photo: { imageId: "p" }, edit: {
        source: { removeBackground: true, cutoutRevision: 3 }, adjust: { brightness: 0.5 }, covers: [{ x: 0, y: 0, width: 0.5, height: 0.1 }],
      } }],
    }).layers;
    expect(layer.edit.source.removeBackground).toBe(false);
    expect(layer.edit.adjust.brightness).toBe(0);
    expect(layer.edit.covers).toHaveLength(1);
  });

  it("keeps labels to one line and refuses a newer version", () => {
    const [layer] = readPictureState({ layers: [{ id: "l", photo: { imageId: "p" }, label: { text: "  Scratch\\n here ", size: 9 } }] }).layers;
    expect(layer.label).toMatchObject({ lines: [layer.label!.text], size: 0.2 });
    expect(layer.label!.lines).toHaveLength(1);
    expect(() => readPictureState({ version: 2 })).toThrow("newer version");
  });
});
