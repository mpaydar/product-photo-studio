import { beforeEach, describe, expect, it, vi } from "vitest";
import { newEditState, readEditState, type EditState } from "../editor/editState";
import type { LocalEdit } from "./edits";
import type { SavedEdit } from "./server";

const here = new Map<string, LocalEdit>();
const server = new Map<string, SavedEdit | "down" | "slow">();
vi.mock("./edits", () => ({ localEdit: (key: string) => here.get(key), startState: () => newEditState() }));
let cutouts: number[] | undefined;
vi.mock("./server", () => ({
  presentCutouts: async () => cutouts,
  getEdit: async (id: string) => {
    const answer = server.get(id) ?? { revision: 0, state: null };
    if (answer === "slow") return new Promise(() => {});
    if (answer === "down") throw new Error("offline");
    return answer;
  },
}));
const { changedSince, currentEdit, drawnFrom } = await import("./currentEdit");

const photo = (key = "k") => ({ key, imageId: key, cutoutRevision: 1 });
const cover = (x: number): EditState => readEditState({ ...newEditState(1), covers: [{ x, y: 0.1, width: 0.2, height: 0.1, color: "#14161a", style: "mosaic" }] });
const now = async () => undefined;
beforeEach(() => { here.clear(); server.clear(); cutouts = undefined; });

describe("the newest edit of a photo", () => {
  it("a failed read isn't 'no edit': never the start look", async () => {
    server.set("k", "down");
    expect(await currentEdit(photo(), now)).toEqual({ kind: "unread" });
  });
  it("no edit anywhere: the start look, with the cutout", async () => {
    const found = await currentEdit(photo(), now);
    expect(found).toMatchObject({ kind: "edit", unasked: false, state: { source: { cutoutRevision: 1 } } });
  });
  it("offline with a copy here: that one, and it says so", async () => {
    server.set("k", "down");
    here.set("k", { state: cover(0.1), base: 2, unsent: false });
    expect(await currentEdit(photo(), now)).toEqual({ kind: "edit", state: cover(0.1), unasked: true });
  });
  it("another device's newer edit is used, not the older copy here", async () => {
    here.set("k", { state: newEditState(1), base: 2, unsent: false });
    server.set("k", { revision: 3, state: cover(0.4) });
    const found = await currentEdit(photo(), now);
    expect(found.kind === "edit" && found.state.covers?.[0].x).toBe(0.4);
  });
  it("an edit here that isn't sent yet is the newest", async () => {
    here.set("k", { state: cover(0.1), base: 2, unsent: true });
    server.set("k", { revision: 2, state: newEditState(1) });
    expect(await currentEdit(photo(), now)).toMatchObject({ kind: "edit", state: cover(0.1) });
  });
  it("changed in both places: neither is taken silently", async () => {
    here.set("k", { state: cover(0.1), base: 2, unsent: true });
    server.set("k", { revision: 3, state: newEditState(1) });
    expect(await currentEdit(photo(), now)).toEqual({ kind: "both" });
  });
  it("a save on its way isn't a change made elsewhere", async () => {
    here.set("k", { state: cover(0.1), base: 2, unsent: true });
    server.set("k", { revision: 3, state: newEditState(1) });
    const found = await currentEdit(photo(), async () => void here.set("k", { state: cover(0.1), base: 3, unsent: true }));
    expect(found).toMatchObject({ kind: "edit", state: cover(0.1) });
  });
});

describe("right before the files leave", () => {
  const drawn = (state: EditState) => new Map([["k", drawnFrom(photo(), state)]]);
  it("nothing changed", async () => {
    here.set("k", { state: cover(0.1), base: 2, unsent: false });
    server.set("k", { revision: 2, state: cover(0.1) });
    expect(await changedSince(drawn(cover(0.1)))).toEqual({ changed: [], unasked: [] });
  });
  it("a part hidden in this browser since, sent or not, whatever the server does: known at once", async () => {
    for (const unsent of [true, false]) for (const answer of ["down", "slow"] as const) {
      here.set("k", { state: newEditState(1), base: 2, unsent: false });
      server.set("k", answer);
      const files = drawn(newEditState(1));
      here.set("k", { state: cover(0.1), base: 3, unsent });
      expect((await changedSince(files, 20)).changed).toEqual(["k"]);
    }
  });
  it("one photo changed here: the others are still asked about", async () => {
    for (const key of ["a", "b", "c"]) here.set(key, { state: newEditState(1), base: 2, unsent: false });
    const files = new Map(["a", "b", "c"].map((key) => [key, drawnFrom(photo(key), newEditState(1))]));
    here.set("a", { state: cover(0.1), base: 2, unsent: true });
    server.set("a", { revision: 2, state: newEditState(1) });
    server.set("b", { revision: 3, state: cover(0.2) });
    server.set("c", "down");
    const found = await changedSince(files);
    expect(found.changed.sort()).toEqual(["a", "b"]);
    expect(found.unasked).toEqual(["c"]);
  });
  it("a part hidden here while the server is being asked", async () => {
    here.set("k", { state: newEditState(1), base: 2, unsent: false });
    server.set("k", "slow");
    const found = changedSince(drawn(newEditState(1)), 40);
    here.set("k", { state: cover(0.1), base: 2, unsent: true });
    expect((await found).changed).toEqual(["k"]);
  });
  it("time runs out before a change in both places is certain: it stays behind", async () => {
    here.set("k", { state: newEditState(1), base: 2, unsent: true });
    server.set("k", { revision: 3, state: cover(0.1) });
    expect((await changedSince(drawn(newEditState(1)), 50)).changed).toEqual(["k"]);
  });
  it("drawn from a newer edit on the server than the copy here: not a change", async () => {
    here.set("k", { state: newEditState(1), base: 2, unsent: false });
    server.set("k", "down");
    const files = drawn(cover(0.1));
    server.set("k", { revision: 3, state: cover(0.1) });
    expect(await changedSince(files)).toEqual({ changed: [], unasked: [] });
    // Another tab brings that same edit in
    here.set("k", { state: cover(0.1), base: 3, unsent: false });
    expect(await changedSince(files)).toEqual({ changed: [], unasked: [] });
  });
  it("a part hidden on another device since", async () => {
    here.set("k", { state: newEditState(1), base: 2, unsent: false });
    server.set("k", { revision: 3, state: cover(0.1) });
    expect((await changedSince(drawn(newEditState(1)))).changed).toEqual(["k"]);
  });
  it("a server that doesn't answer in time: not known to be changed, and it says so", async () => {
    here.set("k", { state: cover(0.1), base: 2, unsent: false });
    server.set("k", "slow");
    expect(await changedSince(drawn(cover(0.1)), 20)).toEqual({ changed: [], unasked: ["k"] });
  });
});

describe("retaken on another device", () => {
  const at = (picture: number | undefined, more: object = {}) => ({ ...photo(), picture, ...more });
  it("no change here and no edit ever saved: revision 0 on both sides, and still not this photo", async () => {
    server.set("k", { revision: 0, state: null, picture: 4 });
    expect(await currentEdit(at(0), now)).toEqual({ kind: "retaken" });
  });
  it("a saved edit here, the newest there or not, sent or not", async () => {
    for (const unsent of [true, false]) for (const [base, revision] of [[2, 2], [2, 3], [0, 0]]) {
      here.set("k", { state: cover(0.1), base, unsent, picture: 0 });
      server.set("k", { revision, state: revision ? newEditState(5) : null, picture: 4 });
      expect(await currentEdit(at(0), now)).toEqual({ kind: "retaken" });
      // The list may know already: the edit here is still of the old one
      expect(await currentEdit(at(4, { cutoutRevision: 5 }), now)).toEqual({ kind: "retaken" });
    }
  });
  it("told at once, without the wait for a save on its way", async () => {
    const wait = vi.fn(now);
    server.set("k", { revision: 0, state: null, picture: 4 });
    await currentEdit(at(0), wait);
    expect(wait).not.toHaveBeenCalled();
  });
  it("two retakes, and one undone there: any other number", async () => {
    here.set("k", { state: cover(0.1), base: 7, unsent: false, picture: 4 });
    server.set("k", { revision: 7, state: cover(0.1), picture: 2 });
    expect(await currentEdit(at(4), now)).toEqual({ kind: "retaken" });
  });
  it("the same picture: as before", async () => {
    here.set("k", { state: cover(0.1), base: 7, unsent: false, picture: 4 });
    server.set("k", { revision: 7, state: cover(0.1), picture: 4 });
    expect(await currentEdit(at(4), now)).toMatchObject({ kind: "edit", state: cover(0.1), unasked: false });
  });
  it("a copy from before numbers were kept", async () => {
    here.set("k", { state: cover(0.1), base: 2, unsent: false });
    // Never retaken
    server.set("k", { revision: 2, state: cover(0.1), picture: 0 });
    expect(await currentEdit(at(0), now)).toMatchObject({ kind: "edit" });
    // Its cutout is of an earlier picture
    server.set("k", { revision: 3, state: newEditState(5), picture: 4 });
    expect(await currentEdit(at(4, { cutoutRevision: 5 }), now)).toEqual({ kind: "retaken" });
    // Above the number, but of a retake that was undone; the server's list tells
    here.set("k", { state: newEditState(5), base: 2, unsent: true });
    server.set("k", { revision: 3, state: newEditState(3), picture: 2 });
    cutouts = [3];
    expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toEqual({ kind: "retaken" });
    cutouts = [3, 5];
    expect((await currentEdit(at(2, { cutoutRevision: 3 }), now)).kind).not.toBe("retaken");
  });
  it("damaged before the update: the server's own edit is of an earlier picture, with the same copy here or none", async () => {
    const entry = at(2, { cutoutRevision: 3 });
    cutouts = [3];
    server.set("k", { revision: 5, state: newEditState(1), picture: 2 });
    expect(await currentEdit(entry, now)).toEqual({ kind: "retaken" });
    here.set("k", { state: newEditState(1), base: 5, unsent: false });
    expect(await currentEdit(entry, now)).toEqual({ kind: "retaken" });
    // Of a retake that was undone, above the number
    here.clear();
    server.set("k", { revision: 5, state: newEditState(4), picture: 2 });
    expect(await currentEdit(entry, now)).toEqual({ kind: "retaken" });
    // Its own, also one made by a tap
    for (const own of [3, 6]) {
      cutouts = [3, 6];
      server.set("k", { revision: 5, state: newEditState(own), picture: 2 });
      expect(await currentEdit(entry, now)).toMatchObject({ kind: "edit", state: newEditState(own) });
    }
  });
  it("an old repaired original, with no cutout or the new one: never drawn", async () => {
    const repaired = (cutout: number | null) => { const s = newEditState(cutout); return readEditState({ ...s, source: { ...s.source, originalRevision: 1 } }); };
    for (const cutout of [null, 3]) {
      here.clear();
      cutouts = [3];
      server.set("k", { revision: 5, state: repaired(cutout), picture: 2 });
      expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toEqual({ kind: "retaken" });
      here.set("k", { state: repaired(cutout), base: 5, unsent: false });
      expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toEqual({ kind: "retaken" });
    }
  });
  it("an edit without a cutout names no picture: nothing to hold against it", async () => {
    server.set("k", { revision: 5, state: newEditState(), picture: 2 });
    here.set("k", { state: newEditState(), base: 5, unsent: false });
    expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toMatchObject({ kind: "edit" });
  });
  it("a copy without a number, of a retake that was undone, back at the first picture", async () => {
    here.set("k", { state: newEditState(3), base: 0, unsent: true });
    server.set("k", { revision: 0, state: null, picture: 0 });
    cutouts = [1];
    expect(await currentEdit(at(0), now)).toEqual({ kind: "retaken" });
    cutouts = [1, 3];
    expect(await currentEdit(at(0), now)).toMatchObject({ kind: "edit", state: newEditState(3) });
  });
  it("the server can't be reached, but the list already knew: the old copy isn't drawn", async () => {
    server.set("k", "down");
    here.set("k", { state: cover(0.1), base: 2, unsent: false, picture: 0 });
    expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toEqual({ kind: "retaken" });
    // Without a number, its cutout tells
    here.set("k", { state: newEditState(1), base: 2, unsent: false });
    expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toEqual({ kind: "retaken" });
    // The same picture: saved from this device's copy, and it says so
    here.set("k", { state: newEditState(3), base: 2, unsent: false, picture: 2 });
    expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toMatchObject({ kind: "edit", unasked: true });
  });
  it("known here already: told at once, however slow the server", async () => {
    server.set("k", "slow");
    here.set("k", { state: cover(0.1), base: 2, unsent: false, picture: 0 });
    expect(await currentEdit(at(2, { cutoutRevision: 3 }), now)).toEqual({ kind: "retaken" });
  });
  it("an older server gives no number: as before", async () => {
    here.set("k", { state: cover(0.1), base: 2, unsent: false });
    server.set("k", { revision: 2, state: cover(0.1) });
    expect(await currentEdit(at(undefined), now)).toMatchObject({ kind: "edit", state: cover(0.1) });
  });
  it("between drawing and saving: its file stays behind, the others go", async () => {
    const files = new Map(["a", "b"].map((key) => [key, drawnFrom({ ...photo(key), picture: 0 }, newEditState(1))]));
    server.set("a", { revision: 0, state: null, picture: 4 });
    server.set("b", { revision: 0, state: null, picture: 0 });
    expect((await changedSince(files)).changed).toEqual(["a"]);
  });
});

it("a choice between two versions that wasn't made yet: no file of either, also when the server can't be asked", async () => {
  for (const answer of ["down", "slow", { revision: 2, state: cover(0.4) }] as const) {
    server.set("k", answer);
    here.set("k", { state: cover(0.4), base: 2, unsent: false, open: { here: cover(0.1) } });
    expect(await currentEdit(photo(), now)).toEqual({ kind: "both" });
  }
});
