import { afterEach, expect, it } from "vitest";
import { setOriginalStamp } from "./server";
import { framePart, photoSources, tileSizes } from "./tiles";

afterEach(() => setOriginalStamp("p", undefined));

it("offers the server's three sizes of a photo, or of its cutout", () => {
  expect(photoSources("p")).toBe("/api/images/p?size=thumb 320w, /api/images/p?size=medium 640w, /api/images/p?size=preview 1600w");
  expect(photoSources("p", 4)).toBe("/api/images/p?revision=4&size=thumb 320w, /api/images/p?revision=4&size=medium 640w, /api/images/p?revision=4&size=preview 1600w");
});

it("asks for a retaken photo's new picture in every size", () => {
  setOriginalStamp("p", 7);
  expect(photoSources("p").match(/v=7/g)).toHaveLength(3);
});

it("gives a tile's real width at each number of columns", () => {
  // 16 px at each side and 12 px between; from 640 px on 32 px at each side, and no wider than 1024 px
  expect(tileSizes()).toBe("(min-width: 1024px) 182px, (min-width: 640px) calc((100vw - 88px) / 3), calc((100vw - 44px) / 2)");
});

it("gives a photo in a collage its part of the tile", () => {
  expect(tileSizes(0.5)).toBe("(min-width: 1024px) 91px, (min-width: 640px) calc((100vw - 88px) * 0.167), calc((100vw - 44px) * 0.25)");
});

it("measures the part by the longer side of the photo's frame", () => {
  expect(framePart({ width: 0.5, height: 1 }, { width: 1000, height: 1000 })).toBe(1);
  expect(framePart({ width: 0.5, height: 0.5 }, { width: 2000, height: 1000 })).toBe(0.5);
  expect(framePart({ width: 0.25, height: 0.5 }, { width: 2000, height: 1000 })).toBe(0.25);
  expect(framePart({ width: 1, height: 0.5 }, { width: 1000, height: 2000 })).toBe(0.5);
});
