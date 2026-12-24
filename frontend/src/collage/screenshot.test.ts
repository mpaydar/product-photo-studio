import { expect, it } from "vitest";
import { edit } from "../editor/editState";
import { newCollage } from "./build";
import { asPhoto, asScreenshot, looksLikeScreenshot, pngFromCamera, pictureWord } from "./screenshot";

const png = (name: string, width: number, height: number, camera = false) => looksLikeScreenshot({ name, width, height, camera });

it("takes a PNG of exactly a screen's size for a screenshot, either way up", () => {
  expect(png("IMG_2041.PNG", 1179, 2556)).toBe(true); // iPhone 15
  expect(png("IMG_2041.PNG", 2556, 1179)).toBe(true);
  expect(png("about.png", 1080, 2400)).toBe(true); // Android
  expect(png("IMG_0007.PNG", 2048, 2732)).toBe(true); // iPad Pro
  expect(png("a.png", 1920, 1080)).toBe(true);
  expect(png("a.png", 3456, 2234)).toBe(true); // MacBook Pro 16
  expect(looksLikeScreenshot({ name: "about", type: "image/png", width: 1080, height: 2400 })).toBe(true);
});

it("takes any other PNG for a photo", () => {
  expect(png("laptop-gps.png", 1280, 960)).toBe(false);
  expect(png("IMG_2041.PNG", 4032, 3024)).toBe(false);
  expect(png("laptop.png", 6000, 4000)).toBe(false);
  expect(png("item.png", 1080, 1080)).toBe(false);
  expect(looksLikeScreenshot({ name: "a.png" })).toBe(false);
});

it("takes a screen-sized PNG for a photo when a camera made it", () => {
  expect(png("laptop.png", 1920, 1080, true)).toBe(false);
});

it("believes a name that says screenshot, whatever the size", () => {
  expect(png("Screenshot 2026-12-22 at 10.15.00.png", 1311, 877)).toBe(true);
  expect(png("Screen Shot 2026-12-22.png", 4032, 3024)).toBe(true);
});

it("never takes another kind of file for one", () => {
  expect(png("IMG_2041.jpg", 1179, 2556)).toBe(false);
  expect(looksLikeScreenshot({ name: "about", type: "image/webp", width: 1080, height: 2400 })).toBe(false);
});

it("claims a screenshot only when the name says so", () => {
  expect(pictureWord("photo", "Screenshot 1.png")).toBe("Photo");
  expect(pictureWord("screenshot", "Screenshot 1.png")).toBe("Screenshot");
  expect(pictureWord("screenshot", "IMG_2041.PNG")).toBe("Upload");
  expect(pictureWord("screenshot", undefined)).toBe("Upload");
});

/** A tiny PNG's bytes: its header, the given chunks, then its pixels. No checksums: nothing here reads them. */
function pngWith(...chunks: [string, Uint8Array][]): Blob {
  const parts: BlobPart[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
  for (const [type, data] of [["IHDR", new Uint8Array(13)] as const, ...chunks, ["IDAT", new Uint8Array(4)] as const]) {
    const head = new DataView(new ArrayBuffer(8));
    head.setUint32(0, data.length);
    [...type].forEach((ch, i) => head.setUint8(4 + i, ch.charCodeAt(0)));
    parts.push(head.buffer, new Uint8Array(data), new Uint8Array(4));
  }
  return new Blob(parts);
}
/** EXIF with these tags in its first directory, all empty. */
function exif(little: boolean, ...tags: number[]): Uint8Array {
  const v = new DataView(new ArrayBuffer(10 + tags.length * 12));
  v.setUint16(0, little ? 0x4949 : 0x4d4d);
  v.setUint16(2, 42, little);
  v.setUint32(4, 8, little);
  v.setUint16(8, tags.length, little);
  tags.forEach((tag, i) => v.setUint16(10 + i * 12, tag, little));
  return new Uint8Array(v.buffer);
}
const MAKE = 0x010f, MODEL = 0x0110, ORIENTATION = 0x0112, EXIF_DATES = 0x8769;

it("finds the camera's make or model in a PNG", async () => {
  expect(await pngFromCamera(pngWith(["tEXt", new Uint8Array(30)], ["eXIf", exif(true, MAKE, ORIENTATION)]))).toBe(true);
  expect(await pngFromCamera(pngWith(["eXIf", exif(false, ORIENTATION, MODEL)]))).toBe(true);
});

it("finds none in a phone's screenshot, which has a date but no camera", async () => {
  expect(await pngFromCamera(pngWith(["eXIf", exif(false, ORIENTATION, EXIF_DATES)]))).toBe(false);
  expect(await pngFromCamera(pngWith())).toBe(false);
});

it("finds none in broken or other files", async () => {
  expect(await pngFromCamera(new Blob(["not a png"]))).toBe(false);
  expect(await pngFromCamera(new Blob([]))).toBe(false);
  expect(await pngFromCamera(pngWith(["eXIf", new Uint8Array([0x49, 0x49, 42, 0, 255, 255, 255, 255])]))).toBe(false);
  expect(await pngFromCamera(pngWith(["eXIf", exif(true, MAKE).slice(0, 10)]))).toBe(false);
});

const layerOf = (cutoutRevision: number | null, screenshot = false) =>
  newCollage([{ key: "k", imageId: "i", width: 1200, height: 900, cutoutRevision, editRevision: 0, screenshot, covers: [] }]).layers[0];

it("cuts a photo out again after photo → screenshot → photo, with its light", () => {
  const cut = layerOf(3);
  const photo = { ...cut, edit: edit(cut.edit, { adjust: { brightness: 0.2, contrast: 0.1 } }) };
  expect(photo.edit.source.removeBackground).toBe(true);
  const shot = asScreenshot(photo);
  expect(shot).toMatchObject({ kind: "screenshot", edit: { source: { removeBackground: false, cutoutRevision: 3 }, adjust: { brightness: 0, contrast: 0 } } });
  expect(asPhoto(shot, { cut: true, adjust: photo.edit.adjust })).toEqual({ layer: photo, needsCutout: false });
});

it("keeps a photo whole that was whole before", () => {
  const cut = layerOf(3);
  const whole = { ...cut, edit: edit(cut.edit, { source: { ...cut.edit.source, removeBackground: false } }) };
  expect(asPhoto(asScreenshot(whole), { cut: false, adjust: whole.edit.adjust })).toEqual({ layer: whole, needsCutout: false });
});

it("cuts out a picture that was taken for a screenshot, asking for a cutout when there is none", () => {
  const ready = asPhoto(layerOf(3, true));
  expect(ready.needsCutout).toBe(false);
  expect(ready.layer).toMatchObject({ kind: "photo", edit: { source: { removeBackground: true, cutoutRevision: 3 } } });
  const none = asPhoto(layerOf(null, true));
  expect(none.needsCutout).toBe(true);
  expect(none.layer).toMatchObject({ kind: "photo", edit: { source: { removeBackground: false, cutoutRevision: null } } });
});
