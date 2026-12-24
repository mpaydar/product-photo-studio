import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditState, readEditState, type Cover, type EditState } from "../editor/editState";
import { ApiError } from "../lib/http";

const server = vi.hoisted(() => ({ getEdit: vi.fn(), putEdit: vi.fn() }));
vi.mock("./server", () => server);
import type { Versions } from "./edits";
const { EditSaver, forgetEdit, localEdit, restartEdit, RETAKEN, sendUnsent, setSavedEdit } = await import("./edits");
const { aboutVersion, mayShowErased, showsCropped, showsHidden } = await import("./versions");

const look = (changes: Partial<EditState> = {}) => readEditState({ ...newEditState(5), ...changes });
const cover = (x: number, width = 0.1): Cover => ({ x, y: 0.4, width, height: 0.05, color: "#14161a" });
const erase = { mode: "erase" as const, size: 0.1, points: [0.5, 0.5, 0.6, 0.5] };
const small = { x: 0, y: 0, width: 0.5, height: 0.5 };
// Can't be combined: tapped away on each
const mine = look({ source: newEditState(6).source, crop: small });
const other = look({ source: newEditState(7).source, covers: [cover(0.2)] });
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r)); };

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k),
  });
  // An older server, which doesn't number pictures (retakenEdits.test.ts has the others)
  server.getEdit.mockReset().mockResolvedValue({ revision: 0, state: null });
  server.putEdit.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("two versions that can't be combined", () => {
  const opened = async () => {
    setSavedEdit("k", mine, 2, true);
    server.getEdit.mockResolvedValue({ revision: 3, state: other });
    const saver = new EditSaver("k", "id", () => {});
    return { saver, got: await saver.load() };
  };

  it("on opening: both are handed over, and nothing is saved over either", async () => {
    const { got } = await opened();
    expect(got).toMatchObject({ failed: true, question: { kind: "versions", here: mine, there: other } });
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(localEdit("k")).toEqual({ state: mine, base: 2, unsent: true, open: { here: mine } });
  });

  it("left without choosing: remembered, and asked again, with what was changed on screen since", async () => {
    const { saver } = await opened();
    const later = look({ ...mine, covers: [cover(0.7)] });
    saver.hold(later);
    expect(localEdit("k")!.open!.here).toEqual(later);
    expect((await new EditSaver("k", "id", () => {}).load()).question).toMatchObject({ here: later, there: other, revision: 3 });
    expect(server.putEdit).not.toHaveBeenCalled();
  });

  it("asked before, and now the server can't be read: Save waits, nothing is taken for the newest", async () => {
    await opened();
    server.getEdit.mockRejectedValue(new ApiError("off", 0));
    expect(await new EditSaver("k", "id", () => {}).load()).toEqual({ failed: true });
    expect(localEdit("k")!.open!.here).toEqual(mine);
  });

  it("another tab's version: this one is kept with the question, and asked again after leaving", async () => {
    setSavedEdit("k", look(), 2);
    server.putEdit.mockResolvedValue(3);
    const tab1 = new EditSaver("k", "id", () => {}), tab2 = new EditSaver("k", "id", () => {});
    tab1.onChoice = vi.fn();
    tab2.save(other);
    await settle();
    tab1.save(mine);
    expect(tab1.onChoice).toHaveBeenCalledTimes(1);
    expect(localEdit("k")).toMatchObject({ state: other, base: 3, open: { here: mine } });
    // The other tab goes on editing: the question stays
    const more = look({ ...other, covers: [cover(0.2), cover(0.8)] });
    tab2.save(more);
    server.getEdit.mockResolvedValue({ revision: 4, state: more });
    await settle();
    expect(localEdit("k")!.open!.here).toEqual(mine);
    const again = new EditSaver("k", "id", () => {});
    const { question } = await again.load();
    expect(question).toMatchObject({ here: mine, there: more });
    expect(await again.keep(question!, mine)).toEqual({ state: mine });
    expect(localEdit("k")!.open).toBeUndefined();
  });

  it("a save sent from Home that can't be combined: known there too, before the photo is opened", async () => {
    setSavedEdit("k", mine, 2, true);
    server.putEdit.mockRejectedValue(new ApiError("x", 409, { code: "edit_conflict" }));
    server.getEdit.mockResolvedValue({ revision: 3, state: other });
    await new EditSaver("k", "id", () => {}).send();
    expect(localEdit("k")!.open!.here).toEqual(mine);
  });

  it("this version kept, then Undo and left: the other one, by now replaced on the server, is still there to choose", async () => {
    const { saver, got } = await opened();
    server.putEdit.mockResolvedValue(4);
    await saver.keep(got.question!, mine);
    await settle();
    server.getEdit.mockResolvedValue({ revision: 4, state: localEdit("k")!.state });
    saver.hold(mine, other);
    const later = look({ ...mine, covers: [cover(0.7)] });
    for (const shown of [mine, later]) {
      saver.hold(shown);
      const again = new EditSaver("k", "id", () => {});
      const { question } = await again.load();
      expect(question).toMatchObject({ here: { covers: shown.covers ?? [], crop: small }, there: other });
      if (shown === later) expect(await again.keep(question!, other)).toEqual({ state: other });
    }
    expect(localEdit("k")!.open).toBeUndefined();
  });

  it("closed, a step made, then the other one kept: that's the one kept, never this one under its name", async () => {
    const { saver, got } = await opened();
    server.putEdit.mockResolvedValue(4);
    saver.hold(mine, other);
    saver.hold(look({ ...mine, covers: [cover(0.7)] }));
    expect(await saver.keep(got.question!, other)).toEqual({ state: other });
    await settle();
    // The server has that one already
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(localEdit("k")!.state).toMatchObject({ covers: other.covers, source: other.source, crop: other.crop });
    expect(localEdit("k")!.open).toBeUndefined();
  });

  it("a question stored without the other version: the server's newest is the other one; with no edit there any more, this one stays", async () => {
    const stored = () => { setSavedEdit("k", other, 2, false); const s = new EditSaver("k", "id", () => {}); s.hold(mine); putState(mine); };
    const putState = (state: EditState) => localStorage.setItem("studio.edit.k", JSON.stringify({ ...localEdit("k"), state }));
    stored();
    const newest = look({ source: newEditState(8).source });
    server.getEdit.mockResolvedValue({ revision: 5, state: newest });
    expect((await new EditSaver("k", "id", () => {}).load()).question).toMatchObject({ here: mine, there: newest, revision: 5 });
    stored();
    server.getEdit.mockResolvedValue({ revision: 5, state: null });
    expect((await new EditSaver("k", "id", () => {}).load()).question).toBeUndefined();
    expect(localEdit("k")).toMatchObject({ state: mine });
    expect(localEdit("k")!.open).toBeUndefined();
  });

  it("a real change by another tab meanwhile is still asked about", async () => {
    const { saver, got } = await opened();
    saver.hold(mine, other);
    const tab = look({ source: newEditState(9).source });
    setSavedEdit("k", tab, 2, true);
    expect(await saver.keep(got.question!, other)).toMatchObject({ again: { there: tab } });
  });

  it("asked about another tab's version, which then meets a newer one on the server: the version of this one stays", async () => {
    const tab = look({ source: newEditState(9).source });
    setSavedEdit("k", tab, 2, true);
    const saver = new EditSaver("k", "id", () => {});
    saver.hold(mine, tab);
    server.getEdit.mockResolvedValue({ revision: 3, state: other });
    server.putEdit.mockRejectedValue(new ApiError("x", 409, { code: "edit_conflict" }));
    sendUnsent([{ key: "k", imageId: "id" }]);
    await settle();
    expect(localEdit("k")).toMatchObject({ state: tab, open: { here: mine } });
  });

  it("the same, and the other device saved once more: still asked, about the version kept here and then the newest", async () => {
    const { saver, got } = await opened();
    server.putEdit.mockResolvedValue(4);
    await saver.keep(got.question!, mine);
    await settle();
    saver.hold(mine, other);
    const later = look({ ...mine, covers: [cover(0.7)] }), newest = look({ source: newEditState(8).source });
    saver.hold(later);
    server.getEdit.mockResolvedValue({ revision: 5, state: newest });
    const again = new EditSaver("k", "id", () => {});
    const { question } = await again.load();
    expect(question).toMatchObject({ here: { covers: later.covers }, there: other });
    expect(await again.keep(question!, (question as Versions).here)).toMatchObject({ again: { here: { covers: later.covers }, there: newest, revision: 5 } });
    expect(localEdit("k")!.open).toBeDefined();
    const retaken = look({ source: { ...newEditState(9).source, originalRevision: 2 } });
    server.getEdit.mockResolvedValue({ revision: 6, state: retaken });
    expect(await new EditSaver("k", "id", () => {}).load()).toMatchObject({ state: retaken, failed: false });
  });

  it("asked because of an edit made while it was loading: that edit is kept with the question", async () => {
    setSavedEdit("k", other, 3);
    server.getEdit.mockResolvedValue({ revision: 3, state: other });
    new EditSaver("k", "id", () => {}).hold(mine, other);
    expect((await new EditSaver("k", "id", () => {}).load()).question).toMatchObject({ here: mine, there: other });
  });

  it("deleted: gone with the photo. Uploaded again: still two versions, so it's still asked", async () => {
    await opened();
    restartEdit("k");
    server.getEdit.mockResolvedValue({ revision: 0, state: null });
    new EditSaver("k", "id", () => {}).hold(mine, other);
    expect((await new EditSaver("k", "id", () => {}).load()).question).toMatchObject({ here: { source: mine.source, crop: small }, there: other });
    forgetEdit("k");
    expect(localEdit("k")).toBeUndefined();
    new EditSaver("k", "id", () => {}).hold(mine, other);
    expect(localEdit("k")).toBeUndefined();
  });

  it("answered, or retaken since: nothing is left open", async () => {
    const { saver, got } = await opened();
    server.putEdit.mockResolvedValue(4);
    await saver.keep(got.question!, other);
    expect(localEdit("k")!.open).toBeUndefined();
    await opened();
    const retaken = look({ source: { ...newEditState(9).source, originalRevision: 2 } });
    server.getEdit.mockResolvedValue({ revision: 5, state: retaken });
    expect(await new EditSaver("k", "id", () => {}).load()).toMatchObject({ state: retaken, failed: false });
    expect(localEdit("k")!.open).toBeUndefined();
    await opened();
    setSavedEdit("k", retaken, 6);
    expect(localEdit("k")!.open).toBeUndefined();
  });

  it("a server that couldn't be read is not a choice", async () => {
    server.getEdit.mockRejectedValue(new ApiError("off", 0));
    expect(await new EditSaver("k", "id", () => {}).load(false)).toEqual({ failed: true });
  });

  it("this version kept: saved as it is, on top of the server's newest, never below its version", async () => {
    const { saver, got } = await opened();
    server.putEdit.mockResolvedValue(4);
    expect(await saver.keep(got.question!, mine)).toEqual({ state: mine });
    await settle();
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    const [, sent, base] = server.putEdit.mock.calls[0];
    expect([base, sent.source.cutoutRevision, sent.crop, sent.version, sent.covers]).toEqual([3, 6, small, other.version, []]);
    expect(localEdit("k")).toMatchObject({ base: 4, unsent: false });
  });

  it("the other one kept: this browser takes it, and there's nothing to send", async () => {
    const { saver, got } = await opened();
    expect(await saver.keep(got.question!, other)).toEqual({ state: other });
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(localEdit("k")).toEqual({ state: other, base: 3, unsent: false });
  });

  it("chosen again after Undo: the version saved a moment ago is one of the two, so it's just saved", async () => {
    const { saver, got } = await opened();
    server.putEdit.mockResolvedValue(4);
    await saver.keep(got.question!, mine);
    await settle();
    server.getEdit.mockResolvedValue({ revision: 4, state: localEdit("k")!.state });
    server.putEdit.mockResolvedValue(5);
    expect(await saver.keep(got.question!, other)).toEqual({ state: other });
    await settle();
    expect(server.putEdit.mock.calls[1][1].covers).toEqual([cover(0.2)]);
    expect(server.putEdit.mock.calls[1][2]).toBe(4);
  });

  it("changed on the server once more meanwhile: not saved over, asked about again", async () => {
    const { saver, got } = await opened();
    const third = look({ source: newEditState(8).source });
    server.getEdit.mockResolvedValue({ revision: 4, state: third });
    expect(await saver.keep(got.question!, mine)).toEqual({ again: { kind: "versions", here: mine, there: third, revision: 4 } });
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(localEdit("k")!.state).toEqual(mine);
  });

  it("shown moved to a retaken photo's cutout, unlike the server's: not taken for a change made meanwhile", async () => {
    const { saver, got } = await opened();
    expect(got.question).toMatchObject({ revision: 3 });
    const moved = readEditState({ ...other, source: newEditState(9).source });
    server.putEdit.mockResolvedValue(4);
    expect(await saver.keep({ ...(got.question as Versions), there: moved }, moved)).toEqual({ state: moved });
    await settle();
    expect(server.putEdit.mock.calls[0][1].source.cutoutRevision).toBe(9);
    expect(server.putEdit.mock.calls[0][2]).toBe(3);
  });

  it("one more step made here while it was being asked: kept with it, and not asked in a circle", async () => {
    const { saver, got } = await opened();
    server.putEdit.mockResolvedValue(4);
    const later = readEditState({ ...mine, adjust: { brightness: 0.3, contrast: 0 } });
    expect(await saver.keep(got.question!, later)).toEqual({ state: later });
    await settle();
    expect(server.putEdit.mock.calls[0][1].adjust.brightness).toBe(0.3);
  });

  it("asked because the photo may have been retaken: that stays said when it's asked again", async () => {
    const { saver, got } = await opened();
    const third = look({ source: newEditState(8).source });
    server.getEdit.mockResolvedValue({ revision: 4, state: third });
    expect(await saver.keep({ ...(got.question as Versions), maybeRetaken: true }, mine)).toEqual({ again: { kind: "versions", here: mine, there: third, revision: 4, maybeRetaken: true } });
  });

  it("retaken meanwhile: the new photo wins, and nothing of the old one lands on it", async () => {
    const { saver, got } = await opened();
    const retaken = look({ source: { ...newEditState(8).source, originalRevision: 7 } });
    server.getEdit.mockResolvedValue({ revision: 4, state: retaken });
    expect(await saver.keep(got.question!, mine)).toEqual({ state: retaken, note: RETAKEN });
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(localEdit("k")).toEqual({ state: retaken, base: 4, unsent: false });
  });

  it("no connection: it says so, and nothing changes", async () => {
    const { saver, got } = await opened();
    server.getEdit.mockRejectedValue(new ApiError("off", 0));
    await expect(saver.keep(got.question!, other)).rejects.toThrow();
    expect(localEdit("k")!.state).toEqual(mine);
  });

  it("a save refused while the editor is open: asked the same way, and nothing more is sent until then", async () => {
    setSavedEdit("k", look({ source: newEditState(6).source }), 2);
    const problem = vi.fn(), asked = vi.fn();
    const saver = new EditSaver("k", "id", problem);
    saver.onChoice = asked;
    server.putEdit.mockRejectedValue(new ApiError("conflict", 409, { code: "edit_conflict" }));
    server.getEdit.mockResolvedValue({ revision: 3, state: other });
    saver.save(mine);
    await settle();
    expect(asked).toHaveBeenCalledWith({ kind: "versions", here: mine, there: other, revision: 3 });
    expect(problem).not.toHaveBeenCalled();
    saver.save(look({ source: newEditState(6).source }));
    await settle();
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    // Kept: saving goes on
    server.putEdit.mockReset().mockResolvedValue(4);
    await saver.keep({ kind: "versions", here: mine, there: other }, mine);
    await settle();
    expect(server.putEdit).toHaveBeenCalledTimes(1);
  });

  it("another tab of this browser: its version is the other one, also when it isn't on the server yet", async () => {
    const start = look();
    setSavedEdit("k", start, 2);
    const asked = vi.fn();
    const saver = new EditSaver("k", "id", () => {});
    saver.onChoice = asked;
    setSavedEdit("k", other, 2, true);
    saver.save(mine);
    expect(asked).toHaveBeenCalledWith({ kind: "versions", here: mine, there: other });
    server.getEdit.mockResolvedValue({ revision: 2, state: start });
    server.putEdit.mockResolvedValue(3);
    expect(await saver.keep({ kind: "versions", here: mine, there: other }, other)).toEqual({ state: other });
    await settle();
    expect(server.putEdit.mock.calls[0][1].covers).toEqual([cover(0.2)]);
  });
});

describe("what is said about a version", () => {
  it("what it hides, erased, cropped or turned, and nothing else", () => {
    expect(aboutVersion(look({ covers: [cover(0.1)] }), look())).toBe("1 part hidden");
    expect(aboutVersion(look({ covers: [cover(0.1), cover(0.5)], brush: [erase], crop: small, orient: { rotate: 90, flip: false } }), look())).toBe("2 parts hidden · erased by brush · cropped · turned");
    expect(aboutVersion(look({ adjust: { brightness: 0.2, contrast: 0 } }), look())).toBe("Nothing hidden or erased");
    expect(aboutVersion(look({ source: { ...look().source, removeBackground: false } }), look())).toBe("With its background");
    expect(aboutVersion(mine, other)).toBe("Different cutout · cropped");
  });
  it("shows a part the other hides, unless it's hidden here too, at least as well", () => {
    expect(showsHidden(look(), look({ covers: [cover(0.2)] }))).toBe(true);
    expect(showsHidden(look({ covers: [cover(0.2)] }), look())).toBe(false);
    expect(showsHidden(look({ covers: [cover(0.1, 0.4)] }), look({ covers: [cover(0.2)] }))).toBe(false);
    expect(showsHidden(look({ covers: [{ ...cover(0.2), style: "mosaic", line: 0.02 }] }), look({ covers: [cover(0.2)] }))).toBe(true);
  });
  it("may show what the other erased: by brush, by tap, or brought back here", () => {
    expect(mayShowErased(look(), look({ brush: [erase] }))).toBe(true);
    expect(mayShowErased(look({ brush: [erase] }), look())).toBe(false);
    expect(mayShowErased(mine, other)).toBe(true);
    expect(mayShowErased(look({ source: { ...look().source, removeBackground: false } }), look())).toBe(true);
    expect(mayShowErased(look({ brush: [erase, { ...erase, mode: "restore" }] }), look({ brush: [erase] }))).toBe(true);
  });
});

describe("cropped away on the other one", () => {
  it("shown here: said; the same part, or less of it: not", () => {
    expect([showsCropped(look(), look({ crop: small })), showsCropped(look({ crop: small }), look()), showsCropped(look({ crop: small }), look({ crop: small }))]).toEqual([true, false, false]);
  });
  it("measured on the photo itself, however it's turned", () => {
    // The left half; on the photo turned right that is its upper half
    const left = look({ crop: { x: 0, y: 0, width: 0.5, height: 1 } });
    const turned = look({ crop: { x: 0, y: 0, width: 1, height: 0.5 }, orient: { rotate: 90, flip: false } });
    expect([showsCropped(left, turned), showsCropped(turned, left)]).toEqual([false, false]);
    expect(showsCropped({ ...turned, crop: left.crop }, left)).toBe(true);
  });
});
