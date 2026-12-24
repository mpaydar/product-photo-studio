import { beforeEach, describe, expect, it, vi } from "vitest";
import { newEditState, readEditState, type EditState } from "../editor/editState";
import type { LocalEdit } from "./edits";
import type { SavedEdit } from "./server";

const here = new Map<string, LocalEdit>();
const server = new Map<string, SavedEdit | "down" | "slow">();
vi.mock("./edits", () => ({ localEdit: (key: string) => here.get(key), startState: () => newEditState() }));
vi.mock("./server", () => ({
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
beforeEach(() => { here.clear(); server.clear(); });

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

it("a choice between two versions that wasn't made yet: no file of either, also when the server can't be asked", async () => {
  for (const answer of ["down", "slow", { revision: 2, state: cover(0.4) }] as const) {
    server.set("k", answer);
    here.set("k", { state: cover(0.4), base: 2, unsent: false, open: { here: cover(0.1) } });
    expect(await currentEdit(photo(), now)).toEqual({ kind: "both" });
  }
});
