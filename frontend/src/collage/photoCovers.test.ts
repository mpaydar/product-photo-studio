import { describe, expect, it } from "vitest";
import { edit, newEditState } from "../editor/editState";
import { withPhotoCovers } from "./photoCovers";
import type { PictureState } from "./pictureState";

const serial = { x: 0.3, y: 0.4, width: 0.2, height: 0.05, color: "#14161a" as const };
const byHand = { x: 0.6, y: 0.1, width: 0.1, height: 0.1, color: "#14161a" as const };
const layer = (id: string, imageId: string, e = newEditState(2)) => ({ id, photo: { imageId, batchId: null }, edit: e });
const picture = (...layers: ReturnType<typeof layer>[]) => ({ layers }) as unknown as PictureState;

describe("a collage layer hides what its photo hides (the tester's Bring back case)", () => {
  it("after a retake's Undo, the photo's serial cover comes into the layer", () => {
    // The layer as a retake left it (no covers, any original); the photo back with its serial hidden
    const p = picture(layer("a", "img1", edit(newEditState(2), { source: { removeBackground: true, originalRevision: null, cutoutRevision: null } })));
    const photo = edit(newEditState(2), { covers: [serial] });
    const { picture: next } = withPhotoCovers(p, (id) => (id === "img1" ? photo : undefined));
    expect(next.layers[0].edit.covers).toEqual([serial]);
  });
  it("keeps the layer's own by-hand covers, and changes nothing the second time", () => {
    const p = picture(layer("a", "img1", edit(newEditState(2), { covers: [byHand] })));
    const photo = edit(newEditState(2), { covers: [serial] });
    const once = withPhotoCovers(p, () => photo).picture;
    expect(once.layers[0].edit.covers).toHaveLength(2);
    expect(withPhotoCovers(once, () => photo).picture).toBe(once);
  });
  it("a layer of another original of the photo keeps its own", () => {
    const own = edit(newEditState(2), { source: { removeBackground: true, originalRevision: 3, cutoutRevision: null } });
    const photo = edit(newEditState(2), { covers: [serial], source: { removeBackground: true, originalRevision: 4, cutoutRevision: null } });
    const p = picture(layer("a", "img1", own));
    expect(withPhotoCovers(p, () => photo).picture).toBe(p);
  });
  it("a photo shown again by the seller adds nothing; other photos' layers stay", () => {
    const p = picture(layer("a", "img1"), layer("b", "img2"));
    expect(withPhotoCovers(p, (id) => (id === "img1" ? newEditState(2) : undefined)).picture).toBe(p);
  });
});

describe("a collage met with the server's copy keeps the server's covers", () => {
  it("adds them to the same layer, keeps its own, and nothing for another photo", async () => {
    const { withServerCovers } = await import("./photoCovers");
    const here = picture(layer("a", "img1", edit(newEditState(2), { covers: [byHand] })), layer("b", "img2"));
    const there = picture(layer("a", "img1", edit(newEditState(2), { covers: [serial] })), layer("b", "imgX", edit(newEditState(2), { covers: [serial] })));
    const { picture: met, tooMany } = withServerCovers(here, there);
    expect(met.layers[0].edit.covers).toHaveLength(2);
    expect(met.layers[1].edit.covers ?? []).toEqual([]);
    expect(tooMany).toEqual([]);
    expect(withServerCovers(met, there).picture).toBe(met);
  });
  it("too many together: the server's covers whole, never some of them", async () => {
    const { withServerCovers } = await import("./photoCovers");
    const many = (n: number, y: number) => Array.from({ length: n }, (_, i) => ({ ...serial, x: i * 0.04, y }));
    const here = picture(layer("a", "img1", edit(newEditState(2), { covers: many(15, 0.1) })));
    const there = picture(layer("a", "img1", edit(newEditState(2), { covers: many(10, 0.8) })));
    const { picture: met, tooMany } = withServerCovers(here, there);
    expect(tooMany).toEqual(["a"]);
    expect(met.layers[0].edit.covers).toEqual(there.layers[0].edit.covers);
  });
});
