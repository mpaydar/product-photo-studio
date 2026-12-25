import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { COPY_MS, smallCopy } from "./smallCopy";

const photo = new Blob(["x"]);
const bitmap = () => ({ width: 1200, height: 900, close: vi.fn() });
const copy = () => smallCopy(photo, 8064, 6048, () => true);
const made = vi.fn(() => "blob:copy");

beforeEach(() => {
  vi.useFakeTimers();
  made.mockClear();
  // Only what the copy needs of a page: a canvas that gives plain grey and a small file
  vi.stubGlobal("document", { createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ drawImage() {}, getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(128) }) }),
    toBlob: (done: (b: Blob) => void) => done(photo),
  }) });
  vi.stubGlobal("URL", { createObjectURL: made });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("a photo that never opens counts as not read, and the next one still has its turn", async () => {
  const open = vi.fn().mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValueOnce(bitmap());
  vi.stubGlobal("createImageBitmap", open);
  const first = copy(), second = copy();
  await vi.advanceTimersByTimeAsync(COPY_MS - 1);
  expect(open).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await first).toBeUndefined();
  expect(await second).toMatchObject({ url: "blob:copy", blur: { id: "blur" } });
});

it("one that opens after the limit is let go of at once, and nothing comes of it", async () => {
  const late = bitmap();
  let answer: (b: unknown) => void = () => undefined;
  vi.stubGlobal("createImageBitmap", () => new Promise((done) => { answer = done; }));
  const got = copy();
  await vi.advanceTimersByTimeAsync(COPY_MS);
  expect(await got).toBeUndefined();
  answer(late);
  await vi.advanceTimersByTimeAsync(0);
  expect(late.close).toHaveBeenCalled();
  expect(made).not.toHaveBeenCalled();
});

it("a photo that opens in time is let go of too, and leaves no timer behind", async () => {
  const b = bitmap();
  vi.stubGlobal("createImageBitmap", async () => b);
  expect(await copy()).toMatchObject({ url: "blob:copy" });
  expect(b.close).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
