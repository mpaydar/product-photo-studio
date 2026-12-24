import { beforeEach, expect, it, vi } from "vitest";
import { newEditState, readEditState, type Cover } from "../editor/editState";
import type { LocalEdit } from "../studio/edits";
import { arrange, newCollage } from "./build";
import { readPictureState } from "./pictureState";

const here = new Map<string, LocalEdit>();
const server = vi.hoisted(() => ({ getEdit: vi.fn() }));
vi.mock("../studio/edits", () => ({ localEdit: (key: string) => here.get(key), startState: () => newEditState() }));
vi.mock("../studio/server", () => server);
const { hiddenParts } = await import("./hiddenParts");

const cover = (x: number, style: Cover["style"] = "mosaic"): Cover => ({ x, y: 0.1, width: 0.2, height: 0.05, color: "#14161a", style });
const state = (...covers: Cover[]) => readEditState({ ...newEditState(1), covers });
const photo = { key: "k", imageId: "i" };
beforeEach(() => { here.clear(); server.getEdit.mockReset().mockResolvedValue({ revision: 0, state: null }); });

it("takes the server's hidden parts, this browser's when they're newer, and none when there are none", async () => {
  expect(await hiddenParts(photo)).toEqual([]);
  server.getEdit.mockResolvedValue({ revision: 3, state: state(cover(0.4)) });
  expect(await hiddenParts(photo)).toEqual([cover(0.4)]);
  // An older copy here
  here.set("k", { state: state(), base: 2, unsent: false });
  expect(await hiddenParts(photo)).toEqual([cover(0.4)]);
  // Changed here since, and not sent yet
  here.set("k", { state: state(cover(0.1, "solid")), base: 3, unsent: true });
  expect(await hiddenParts(photo)).toEqual([cover(0.1, "solid")]);
});

it("changed here and somewhere else: everything hidden in either stays hidden", async () => {
  server.getEdit.mockResolvedValue({ revision: 3, state: state(cover(0.4), cover(0.1)) });
  here.set("k", { state: state(cover(0.1), cover(0.7)), base: 2, unsent: true });
  expect(await hiddenParts(photo)).toEqual([cover(0.1), cover(0.7), cover(0.4)]);
});

it("retaken on another device: the collage may still draw the old picture, so what's hidden here stays hidden too", async () => {
  here.set("k", { state: state(cover(0.1)), base: 2, unsent: false, picture: 0 });
  server.getEdit.mockResolvedValue({ revision: 3, state: state(cover(0.4)), picture: 4 });
  expect(await hiddenParts({ ...photo, picture: 0 })).toEqual([cover(0.1), cover(0.4)]);
  server.getEdit.mockResolvedValue({ revision: 0, state: null, picture: 4 });
  expect(await hiddenParts({ ...photo, picture: 0 })).toEqual([cover(0.1)]);
});

it("a read that failed, or takes too long, is never 'nothing hidden'", async () => {
  here.set("k", { state: state(cover(0.1)), base: 2, unsent: false });
  server.getEdit.mockRejectedValue(new Error("offline"));
  expect(await hiddenParts(photo)).toBeUndefined();
  server.getEdit.mockReturnValue(new Promise(() => {}));
  expect(await hiddenParts(photo, 10)).toBeUndefined();
});

it("more hidden in the two copies than a photo can have isn't a failed read: trying again won't help", async () => {
  const many = (y: number) => Array.from({ length: 12 }, (_, i) => ({ ...cover(i / 20), y }));
  server.getEdit.mockResolvedValue({ revision: 3, state: state(...many(0.1)) });
  here.set("k", { state: state(...many(0.5)), base: 2, unsent: true });
  expect(await hiddenParts(photo)).toBe("full");
});

it("reads what was hidden here while the server was answering", async () => {
  server.getEdit.mockImplementation(async () => { here.set("k", { state: state(cover(0.2)), base: 0, unsent: true }); return { revision: 0, state: null }; });
  expect(await hiddenParts(photo)).toEqual([cover(0.2)]);
});

it("a new collage has them on every photo and screenshot, in every kind, shape and after storing", () => {
  const made = (screenshot: boolean, n: number) => ({ key: `k${n}`, imageId: `i${n}`, width: 1200, height: 900, cutoutRevision: 1, editRevision: 0, screenshot, covers: [cover(0.1 * n), cover(0.5, "solid")] });
  const photos = [made(false, 1), made(true, 2)];
  const sizes = Object.fromEntries(photos.map((p, i) => [`layer-${i + 1}`, p]));
  const p = newCollage(photos);
  for (const q of [p, newCollage(photos, "group"), arrange(p, sizes, { kind: "group" }), arrange(p, sizes, { shape: "wide" }), readPictureState(JSON.parse(JSON.stringify(p)))]) {
    expect(q.layers.map((l) => l.edit.covers)).toEqual(photos.map((x) => x.covers));
  }
});
