import { beforeEach, expect, it, vi } from "vitest";
import { newEditState, readEditState, type Cover, type EditState } from "../editor/editState";
import type { LocalEdit } from "../studio/edits";
import { arrange, newCollage } from "./build";
import { readPictureState } from "./pictureState";

const here = new Map<string, LocalEdit>();
const server = vi.hoisted(() => ({ getEdit: vi.fn(), hasRevision: vi.fn(), presentCutouts: vi.fn(async () => [3]) }));
vi.mock("../studio/edits", async (original) => ({ ...(await original<typeof import("../studio/edits")>()), localEdit: (key: string) => here.get(key), startState: () => newEditState() }));
vi.mock("../studio/server", () => server);
const { asLeft } = await import("./asLeft");
const { meetEdits } = await import("../studio/edits");

const cover = (x: number, style: Cover["style"] = "mosaic"): Cover => ({ x, y: 0.1, width: 0.2, height: 0.05, color: "#14161a", style });
const state = (...covers: Cover[]) => readEditState({ ...newEditState(1), covers });
const photo = { key: "k", imageId: "i" };
const parts = async () => { const left = await asLeft(photo); return typeof left === "object" ? left.covers : left; };
beforeEach(() => { here.clear(); server.getEdit.mockReset().mockResolvedValue({ revision: 0, state: null }); server.hasRevision.mockReset().mockResolvedValue(true); });

it("takes the server's hidden parts, this browser's when they're newer, and none when there are none", async () => {
  expect(await parts()).toEqual([]);
  server.getEdit.mockResolvedValue({ revision: 3, state: state(cover(0.4)) });
  expect(await parts()).toEqual([cover(0.4)]);
  // An older copy here
  here.set("k", { state: state(), base: 2, unsent: false });
  expect(await parts()).toEqual([cover(0.4)]);
  // Changed here since, and not sent yet
  here.set("k", { state: state(cover(0.1, "solid")), base: 3, unsent: true });
  expect(await parts()).toEqual([cover(0.1, "solid")]);
});

it("changed here and somewhere else: everything hidden in either stays hidden", async () => {
  server.getEdit.mockResolvedValue({ revision: 3, state: state(cover(0.4), cover(0.1)) });
  here.set("k", { state: state(cover(0.1), cover(0.7)), base: 2, unsent: true });
  expect(await parts()).toEqual([cover(0.1), cover(0.7), cover(0.4)]);
});

it("a read that failed, or takes too long, is never 'nothing hidden'", async () => {
  here.set("k", { state: state(cover(0.1)), base: 2, unsent: false });
  server.getEdit.mockRejectedValue(new Error("offline"));
  expect(await asLeft(photo)).toBeUndefined();
  server.getEdit.mockReturnValue(new Promise(() => {}));
  expect(await asLeft(photo, 10)).toBeUndefined();
});

it("more hidden in the two copies than a photo can have isn't a failed read: trying again won't help", async () => {
  const many = (y: number) => Array.from({ length: 12 }, (_, i) => ({ ...cover(i / 20), y }));
  server.getEdit.mockResolvedValue({ revision: 3, state: state(...many(0.1)) });
  here.set("k", { state: state(...many(0.5)), base: 2, unsent: true });
  expect(await asLeft(photo)).toBe("full");
});

it("reads what was hidden here while the server was answering", async () => {
  server.getEdit.mockImplementation(async () => { here.set("k", { state: state(cover(0.2)), base: 0, unsent: true }); return { revision: 0, state: null }; });
  expect(await parts()).toEqual([cover(0.2)]);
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

const erase = { mode: "erase" as const, size: 0.1, points: [0.5, 0.5, 0.6, 0.5] };
const worked = readEditState({ ...newEditState(4), crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 }, orient: { rotate: 90, flip: true }, brush: [erase], covers: [cover(0.4)] });

it("takes the crop, the turn, the strokes and the cutout version the edit uses", async () => {
  server.getEdit.mockResolvedValue({ revision: 2, state: worked });
  expect(await asLeft({ ...photo, cutoutRevision: 6 })).toEqual({ covers: [cover(0.4)], crop: worked.crop, orient: worked.orient, brush: [erase], cutoutRevision: 4 });
  expect(server.hasRevision).toHaveBeenCalledWith("i", 4);
});

it("an edit from before the cutout uses the photo's; one never made asks for nothing", async () => {
  server.getEdit.mockResolvedValue({ revision: 2, state: { ...worked, source: { ...worked.source, cutoutRevision: null }, brush: [] } });
  expect(await asLeft({ ...photo, cutoutRevision: 6 })).toMatchObject({ cutoutRevision: 6 });
  expect(server.hasRevision).not.toHaveBeenCalled();
});

it("a cutout version that's gone, or can't be asked about, is never swapped for another", async () => {
  server.getEdit.mockResolvedValue({ revision: 2, state: worked });
  server.hasRevision.mockResolvedValue(false);
  expect(await asLeft(photo)).toBeUndefined();
  server.hasRevision.mockRejectedValue(new Error("offline"));
  expect(await asLeft(photo)).toBeUndefined();
});

it("cropped or erased differently in two places: brought together as the editor does, showing no more than either", async () => {
  server.getEdit.mockResolvedValue({ revision: 3, state: worked });
  // Not erased here, and cropped: what was erased or hidden there stays so, and only what both crops show
  const crop = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
  const mine = readEditState({ ...newEditState(4), orient: worked.orient, crop });
  here.set("k", { state: mine, base: 2, unsent: true });
  const left = await asLeft(photo);
  expect(left).toMatchObject({ covers: [cover(0.4)], brush: [erase], cutoutRevision: meetEdits(mine, worked)!.state.source.cutoutRevision });
  expect(left).toMatchObject({ crop: meetEdits(mine, worked)!.state.crop });
});

it("turned differently in two places: nobody can say which part to show, so neither is picked", async () => {
  server.getEdit.mockResolvedValue({ revision: 3, state: worked });
  const orient = { ...worked.orient, rotate: worked.orient.rotate === 180 ? 0 : 180 };
  here.set("k", { state: readEditState({ ...worked, orient, crop: { x: 0, y: 0, width: 0.3, height: 0.3 } }), base: 2, unsent: true });
  expect(await asLeft(photo)).toBe("two");
});

it("asked which of two versions to keep, and not answered: not made of either, also when they could be combined or the server is away", async () => {
  const mine = readEditState({ ...newEditState(4), covers: [cover(0.4)] });
  here.set("k", { state: mine, base: 3, unsent: false, open: { here: mine, there: newEditState(4) } });
  server.getEdit.mockResolvedValue({ revision: 3, state: mine });
  expect(await asLeft(photo)).toBe("two");
  server.getEdit.mockRejectedValue(new Error("offline"));
  expect(await asLeft(photo)).toBe("two");
});

it("never brought together when that could show what either erased", async () => {
  vi.useFakeTimers();
  const two = async (mine: Partial<EditState>, theirs: Partial<EditState>) => {
    server.getEdit.mockResolvedValue({ revision: 3, state: readEditState({ ...newEditState(5), ...theirs }) });
    here.set("k", { state: readEditState({ ...newEditState(5), ...mine }), base: 2, unsent: true });
    // Looked at a few times first, as a save may be on its way
    const left = asLeft({ ...photo, cutoutRevision: 5 });
    await vi.advanceTimersByTimeAsync(3000);
    return left;
  };
  const other = { ...erase, points: [0.1, 0.1, 0.2, 0.1] }, back = { ...erase, mode: "restore" as const };
  const small = { x: 0, y: 0, width: 0.5, height: 0.5 };
  // Tapped away on each: a version of the cutout holds only its own
  expect(await two({ source: newEditState(6).source, crop: small }, { source: newEditState(7).source })).toBe("two");
  // Brought back on one would be painted over what the other erased
  expect(await two({ brush: [other, back] }, { brush: [other, erase] })).toBe("two");
  expect(await two({ brush: [erase, back] }, { brush: [erase, back, erase] })).toBe("two");
  // The same crop of a photo turned differently is another part of it
  expect(await two({ crop: small, orient: { rotate: 90, flip: false } }, { crop: small })).toBe("two");
  // Brought back here after all that was there: the other one still hides it
  expect(await two({ brush: [erase, back] }, { brush: [erase] })).toBe("two");
  // Nothing at risk: erased on both; turned, with nothing cropped
  expect(await two({ brush: [erase] }, { brush: [other] })).toMatchObject({ brush: [other, erase] });
  expect(await two({ orient: { rotate: 90, flip: false }, brush: [erase] }, {})).toMatchObject({ orient: { rotate: 90 } });
  vi.useRealTimers();
});

it("retaken on another device: never brought together with the new photo, nor taken for its hidden parts", async () => {
  // Hidden on the old one, with or without an edit on the new one, sent or not
  for (const unsent of [true, false]) for (const saved of [{ revision: 0, state: null }, { revision: 3, state: newEditState(3) }]) {
    here.set("k", { state: state(cover(0.1)), base: 0, unsent, picture: 0 });
    server.getEdit.mockResolvedValue({ ...saved, picture: 2 });
    expect(await asLeft({ ...photo, picture: 2, cutoutRevision: 3 })).toBe("retaken");
  }
  // The server's own edit was damaged before the update, and there's no copy here: not the same as unread
  here.clear();
  server.getEdit.mockResolvedValue({ revision: 3, state: state(cover(0.1)), picture: 2 });
  expect(await asLeft({ ...photo, picture: 2, cutoutRevision: 3 })).toBe("retaken");
  // In the moment between the two looks
  here.set("k", { state: state(cover(0.1)), base: 2, unsent: true, picture: 0 });
  server.getEdit.mockReset().mockResolvedValue({ revision: 4, state: newEditState(3), picture: 2 });
  for (let i = 0; i < 4; i++) server.getEdit.mockResolvedValueOnce({ revision: 3, state: state(cover(0.4)), picture: 0 });
  expect(await asLeft({ ...photo, picture: 0, cutoutRevision: 1 })).toBe("retaken");
});
