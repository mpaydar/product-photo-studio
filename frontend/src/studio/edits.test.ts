import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edit, newEditState, type EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { COMBINED, EditSaver, forgetEdit, KEPT_HERE, isPlainLook, loadLocalEdit, localEdit, meetEdits, meetSince, restartEdit, RETAKEN, RETRY_MS, sendUnsent, setSavedEdit, startState } from "./edits";
import { useSaves, worstSave } from "./saves";

const server = vi.hoisted(() => ({ getEdit: vi.fn(), putEdit: vi.fn() }));
vi.mock("./server", () => server);

const bright = (brightness: number): EditState => edit(newEditState(1), { adjust: { brightness, contrast: 0 } });
const settle = () => new Promise((r) => setTimeout(r));
let problems: string[];
const saver = () => new EditSaver("k", "id", (p) => problems.push(p));

beforeEach(() => {
  problems = [];
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  server.getEdit.mockReset();
  server.putEdit.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

it("sends one save at a time, and then only the latest edits", async () => {
  let finish = (_: number) => {};
  server.putEdit.mockImplementationOnce(() => new Promise((r) => (finish = r))).mockResolvedValue(2);
  const s = saver();
  s.save(bright(0.1));
  s.save(bright(0.2));
  s.save(bright(0.3));
  expect(server.putEdit).toHaveBeenCalledTimes(1);
  finish(1);
  await settle();
  expect(server.putEdit.mock.calls.map(([, state, base]) => [state.adjust.brightness, base])).toEqual([[0.1, 0], [0.3, 1]]);
});

it("doesn't send the same edits again", async () => {
  server.putEdit.mockResolvedValue(1);
  const s = saver();
  s.save(bright(0.1));
  await settle();
  s.save(bright(0.1));
  await settle();
  expect(server.putEdit).toHaveBeenCalledTimes(1);
});

it("keeps edits while offline and sends them when the photo is opened again", async () => {
  server.putEdit.mockRejectedValueOnce(new ApiError("offline", 0)).mockResolvedValue(1);
  saver().save(bright(0.4));
  await settle();
  expect(problems).toEqual([]);
  expect(loadLocalEdit("k")).toEqual(bright(0.4));
  server.getEdit.mockResolvedValue({ revision: 0, state: null });
  expect(await saver().newer()).toBeUndefined();
  await settle();
  expect(server.putEdit).toHaveBeenLastCalledWith("id", bright(0.4), 0);
});

it("sends edits again by itself when the server was briefly unreachable", async () => {
  vi.useFakeTimers();
  try {
    server.putEdit.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockRejectedValueOnce(new ApiError("restarting", 502)).mockResolvedValue(1);
    saver().save(bright(0.5));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(server.putEdit).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(server.putEdit).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3);
    expect(server.putEdit).toHaveBeenCalledTimes(3);
    expect(problems).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("opens edits made on another device", async () => {
  server.getEdit.mockResolvedValue({ revision: 5, state: bright(0.7) });
  expect(await saver().newer()).toEqual(bright(0.7));
  expect(loadLocalEdit("k")).toEqual(bright(0.7));
});

it("never overwrites edits from another window: when the two can't meet, it stops and says so", async () => {
  server.putEdit.mockRejectedValue(new ApiError("conflict", 409, { code: "edit_conflict" }));
  const s = saver();
  s.save(bright(0.1));
  await settle();
  s.save(bright(0.2));
  await settle();
  expect(server.putEdit).toHaveBeenCalledTimes(1);
  expect(problems[0]).toContain("another window");
});

it("saves everything again after a photo was uploaded anew", async () => {
  server.putEdit.mockResolvedValue(3);
  saver().save(bright(0.1));
  await settle();
  restartEdit("k");
  server.getEdit.mockResolvedValue({ revision: 0, state: null });
  await saver().newer();
  await settle();
  expect(server.putEdit).toHaveBeenLastCalledWith("id", bright(0.1), 0);
});

describe("flush before a retake", () => {
  it("sends the waiting edit and answers the new revision", async () => {
    server.putEdit.mockResolvedValueOnce(5);
    const saver = new EditSaver("k", "id", () => {});
    setSavedEdit("k", newEditState(), 4, true);
    await expect(saver.flush()).resolves.toBe(5);
    expect(server.putEdit).toHaveBeenCalledWith("id", expect.anything(), 4);
  });
  it("fails, without a retake, when the save can't be sent", async () => {
    server.putEdit.mockRejectedValueOnce(new ApiError("Can't reach the server.", 0));
    const saver = new EditSaver("k", "id", () => {});
    setSavedEdit("k", newEditState(), 4, true);
    await expect(saver.flush()).rejects.toMatchObject({ status: 0 });
  });
});

it("sends nothing more once the photo is being deleted, not even a retry that was due", async () => {
  vi.useFakeTimers();
  try {
    server.putEdit.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(1);
    const s = saver();
    s.save(bright(0.5));
    await vi.advanceTimersByTimeAsync(0);
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    s.stop();
    s.save(bright(0.7));
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3);
    expect(server.putEdit).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("stops quietly when the photo is gone from the server", async () => {
  vi.useFakeTimers();
  try {
    server.putEdit.mockRejectedValue(new ApiError("Not found", 404));
    const s = saver();
    s.save(bright(0.5));
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3);
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    expect(problems).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

describe("what the seller sees of a save", () => {
  const seen = () => worstSave(useSaves.getState().saves);
  it("is being saved, then not saved yet, then nothing once it is", async () => {
    vi.useFakeTimers();
    try {
      let fail = (_: unknown) => {};
      server.putEdit.mockImplementationOnce(() => new Promise((_, no) => (fail = no))).mockResolvedValue(1);
      saver().save(bright(0.7));
      expect(seen()).toBe("saving");
      fail(new ApiError("offline", 0));
      await vi.advanceTimersByTimeAsync(0);
      expect(seen()).toBe("unsaved");
      await vi.advanceTimersByTimeAsync(RETRY_MS);
      expect(seen()).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

it("sends edits left from an earlier visit without opening the photo", async () => {
  server.putEdit.mockResolvedValue(5);
  setSavedEdit("left", bright(0.2), 4, true);
  setSavedEdit("done", bright(0.3), 4);
  sendUnsent([{ key: "left", imageId: "L" }, { key: "done", imageId: "D" }, { key: "none", imageId: "N" }]);
  await settle();
  expect(server.putEdit.mock.calls).toEqual([["L", bright(0.2), 4]]);
});

it("never sends one photo's edits twice at the same time, also from two savers", async () => {
  let finish = (_: number) => {};
  server.putEdit.mockImplementationOnce(() => new Promise((r) => (finish = r))).mockResolvedValue(2);
  saver().save(bright(0.1));
  saver().save(bright(0.2));
  expect(server.putEdit).toHaveBeenCalledTimes(1);
  finish(1);
  await settle();
  expect(server.putEdit.mock.calls.map(([, state, base]) => [state.adjust.brightness, base])).toEqual([[0.1, 0], [0.2, 1]]);
  expect(problems).toEqual([]);
});

describe("when this browser can't keep an edit", () => {
  let kept: Map<string, string>;
  let room: boolean;
  /** Storage that is full: what's there can be read, nothing more fits. */
  const full = () => {
    kept = new Map();
    room = false;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (!room) throw new DOMException("full", "QuotaExceededError");
        kept.set(k, v);
      },
      removeItem: (k: string) => kept.delete(k),
    });
  };
  /** Storage that is switched off: any use of it throws. */
  const off = () => {
    const no = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: no, setItem: no, removeItem: no });
  };
  const sent = () => server.putEdit.mock.calls.map(([, state, base]) => [state.adjust.brightness, base]);
  const seen = () => worstSave(useSaves.getState().saves);
  afterEach(() => forgetEdit("k"));

  for (const [name, storage] of [["full", full], ["off", off]] as const) {
    it(`sends it all the same, storage ${name}, and the next one from the new revision`, async () => {
      storage();
      server.putEdit.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
      const s = saver();
      s.save(bright(0.1));
      await settle();
      s.save(bright(0.2));
      await settle();
      expect(sent()).toEqual([[0.1, 0], [0.2, 1]]);
      expect(loadLocalEdit("k")).toEqual(bright(0.2));
      expect(seen()).toBeUndefined();
      expect(problems).toEqual([]);
    });
    it(`sends the latest of quick edits while the first is on its way, storage ${name}`, async () => {
      storage();
      let finish = (_: number) => {};
      server.putEdit.mockImplementationOnce(() => new Promise((r) => (finish = r))).mockResolvedValue(2);
      const s = saver();
      s.save(bright(0.1));
      s.save(bright(0.2));
      s.save(bright(0.3));
      finish(1);
      await settle();
      expect(sent()).toEqual([[0.1, 0], [0.3, 1]]);
    });
    it(`says "not saved yet" offline until it is saved, storage ${name}`, async () => {
      vi.useFakeTimers();
      try {
        storage();
        server.putEdit.mockRejectedValueOnce(new ApiError("offline", 0)).mockResolvedValue(1);
        saver().save(bright(0.4));
        await vi.advanceTimersByTimeAsync(0);
        expect(seen()).toBe("unsaved");
        await vi.advanceTimersByTimeAsync(RETRY_MS);
        expect(sent()).toEqual([[0.4, 0], [0.4, 0]]);
        expect(seen()).toBeUndefined();
      } finally {
        vi.useRealTimers();
      }
    });
    it(`a retake straight after an edit starts from that edit, storage ${name}`, async () => {
      storage();
      server.putEdit.mockResolvedValueOnce(7);
      const s = saver();
      s.save(bright(0.5));
      await expect(s.flush()).resolves.toBe(7);
      expect(sent()).toEqual([[0.5, 0]]);
      // What the retake answers is known too, for the next edit
      setSavedEdit("k", bright(0.5), 8);
      server.putEdit.mockResolvedValueOnce(9);
      s.save(bright(0.6));
      await settle();
      expect(sent().at(-1)).toEqual([0.6, 8]);
    });
  }

  it("a full storage's older copy doesn't stand in for the newer edit", async () => {
    full();
    kept.set("studio.edit.k", JSON.stringify({ state: bright(0.1), base: 3, unsent: false }));
    server.putEdit.mockResolvedValue(4);
    saver().save(bright(0.2));
    await settle();
    expect(sent()).toEqual([[0.2, 3]]);
    expect(loadLocalEdit("k")).toEqual(bright(0.2));
  });
  it("goes back to the browser's copy once there's room, so another tab's edit isn't hidden", async () => {
    full();
    server.putEdit.mockResolvedValue(1);
    const s = saver();
    s.save(bright(0.1));
    await settle();
    room = true;
    s.save(bright(0.2));
    await settle();
    kept.set("studio.edit.k", JSON.stringify({ state: bright(0.9), base: 5, unsent: false }));
    expect(loadLocalEdit("k")).toEqual(bright(0.9));
  });
  it("forgets it with the photo", async () => {
    full();
    server.putEdit.mockResolvedValue(1);
    saver().save(bright(0.1));
    await settle();
    forgetEdit("k");
    expect(loadLocalEdit("k")).toBeUndefined();
  });
});

describe("load: the server's edits couldn't be read", () => {
  it("offline with no copy here: failed, so the editor holds Save", async () => {
    server.getEdit.mockRejectedValue(new ApiError("offline", 0));
    expect(await saver().load()).toEqual({ failed: true });
    server.getEdit.mockRejectedValue(new ApiError("server error", 500));
    expect(await saver().load()).toEqual({ failed: true });
  });
  it("offline with this browser's copy: not failed (that copy is used)", async () => {
    setSavedEdit("k", bright(0.2), 3);
    server.getEdit.mockRejectedValue(new ApiError("offline", 0));
    expect(await saver().load()).toEqual({ failed: false });
  });
  it("a server without saved edits (404): nothing to miss", async () => {
    server.getEdit.mockRejectedValue(new ApiError("not found", 404));
    expect(await saver().load()).toEqual({ failed: false });
  });
  it("Try again that works: the server's edit, not failed", async () => {
    server.getEdit.mockRejectedValueOnce(new ApiError("offline", 0)).mockResolvedValue({ revision: 2, state: bright(0.5) });
    expect((await saver().load()).failed).toBe(true);
    expect(await saver().load()).toEqual({ state: bright(0.5), server: bright(0.5), failed: false });
  });
});

describe("changed here and on another device", () => {
  const cover = (x: number) => ({ x, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" as const });
  const hid = (state: EditState, ...xs: number[]) => edit(state, { covers: xs.map(cover) });

  it("an unsent part hidden here is never lost to the server's newer edit: both sides' hidden parts stay", async () => {
    // Saved at revision 3, then a part hidden here that couldn't be sent yet
    setSavedEdit("k", hid(bright(0.2), 0.1), 3, true);
    // Meanwhile the other device hid another part and changed the light
    server.getEdit.mockResolvedValue({ revision: 4, state: hid(bright(0.6), 0.5) });
    server.putEdit.mockResolvedValue(5);
    const got = await saver().load();
    expect(got.failed).toBe(false);
    expect(got.note).toBe(COMBINED);
    expect(got.state!.covers!.map((c) => c.x)).toEqual([0.1, 0.5]);
    // The rest is as it is here
    expect(got.state!.adjust.brightness).toBe(0.2);
    await settle();
    // Sent from the server's revision: no conflict, and nothing of the other device's hidden parts is lost
    expect(server.putEdit).toHaveBeenCalledWith("id", got.state, 4);
    expect(localEdit("k")).toMatchObject({ base: 5, unsent: false });
  });
  it("nothing hidden elsewhere: this device's version is kept, and the seller is told", async () => {
    setSavedEdit("k", hid(bright(0.2), 0.1), 3, true);
    server.getEdit.mockResolvedValue({ revision: 4, state: bright(0.6) });
    server.putEdit.mockResolvedValue(5);
    const got = await saver().load();
    expect(got.note).toBe(KEPT_HERE);
    expect(got.state).toEqual(hid(bright(0.2), 0.1));
  });
  it("nothing changed here: the server's edit, as before, with nothing to say", async () => {
    setSavedEdit("k", bright(0.2), 3);
    server.getEdit.mockResolvedValue({ revision: 4, state: hid(bright(0.6), 0.5) });
    const got = await saver().load();
    expect(got).toEqual({ state: hid(bright(0.6), 0.5), server: hid(bright(0.6), 0.5), failed: false });
  });
  it("too many hidden parts to keep both: failed, so nothing is saved over either", async () => {
    const many = (y: number) => edit(bright(0.2), { covers: Array.from({ length: 20 }, (_, i) => ({ x: i / 40, y, width: 0.01, height: 0.01, color: "#14161a" as const })) });
    setSavedEdit("k", many(0.1), 3, true);
    server.getEdit.mockResolvedValue({ revision: 4, state: many(0.6) });
    expect(await saver().load()).toEqual({ failed: true });
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("an editor already changed on screen meets the server's edit the same way (meetEdits)", () => {
    const screen = hid(bright(0.3), 0.1);
    const met = meetEdits(screen, hid(bright(0.9), 0.5, 0.1));
    expect(met!.state.covers!.map((c) => c.x)).toEqual([0.1, 0.5]);
    expect(met!.state.adjust.brightness).toBe(0.3);
    expect(meetEdits(screen, screen)).toEqual({ state: screen });
  });
  it("retaken on the other device: the new photo wins, as a retake does, and the seller is told", () => {
    const retaken = edit(bright(0.5), { source: { ...bright(0.5).source, originalRevision: 2 } });
    expect(meetEdits(hid(bright(0.3), 0.1), retaken)).toEqual({ state: retaken, note: RETAKEN });
  });
});

describe("opening is never a change (a slow or failed load)", () => {
  const cover = (x: number) => ({ x, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" as const });
  const crop = (x: number, width: number) => ({ x, y: 0, width, height: 1 });
  const stroke = (x: number) => ({ mode: "erase" as const, size: 0.05, points: [x, 0.5] });
  const theirs = edit(newEditState(1), { crop: crop(0.2, 0.6), brush: [stroke(0.1)], covers: [cover(0.5)] });

  it("no copy here when opened, and the load fails: failed, so Save waits", async () => {
    // Even if something wrote a copy meanwhile, it isn't the seller's
    setSavedEdit("k", newEditState(1), 0, true);
    server.getEdit.mockRejectedValue(new ApiError("offline", 0));
    expect((await saver().load(false)).failed).toBe(true);
    expect((await saver().load(true)).failed).toBe(false);
  });
  it("nothing changed since opening: the server's edit whole", () => {
    const opened = newEditState(1);
    expect(meetSince(opened, opened, theirs)).toEqual({ state: theirs });
  });
  it("light changed while loading: kept, and the server's crop, erased parts and hidden parts come in", () => {
    const opened = newEditState(1);
    const here = edit(opened, { adjust: { ...opened.adjust, brightness: 0.4 } });
    const met = meetSince(opened, here, theirs)!;
    expect(met.state.adjust.brightness).toBe(0.4);
    expect(met.state.crop).toEqual(theirs.crop);
    expect(met.state.brush).toEqual(theirs.brush);
    expect(met.state.covers).toEqual(theirs.covers);
    expect(met.note).toBe(COMBINED);
  });
  it("both erased and both cropped: every stroke, and only what both crops show", () => {
    const opened = newEditState(1);
    const here = edit(opened, { crop: crop(0.1, 0.6), brush: [stroke(0.9)] });
    const met = meetSince(opened, here, theirs)!;
    expect(met.state.brush.map((s) => s.points[0])).toEqual([0.1, 0.9]);
    expect(met.state.crop.x).toBeCloseTo(0.2);
    expect(met.state.crop.width).toBeCloseTo(0.5);
  });
  it("too many hidden parts together: undefined, nothing is saved over either", () => {
    const many = (y: number) => Array.from({ length: 20 }, (_, i) => ({ x: i / 40, y, width: 0.01, height: 0.01, color: "#14161a" as const }));
    const opened = newEditState(1);
    expect(meetSince(opened, edit(opened, { covers: many(0.1) }), edit(opened, { covers: many(0.6) }))).toBeUndefined();
  });
});

describe("hidden anywhere stays hidden (Moe's and Akil's cases)", () => {
  const cover = (x: number) => ({ x, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" as const });
  const crop = (x: number, width: number) => ({ x, y: 0, width, height: 1 });
  const base = edit(newEditState(2), { source: { removeBackground: true, originalRevision: null, cutoutRevision: 2 } });
  const theirs = edit(base, { crop: crop(0.2, 0.6), brush: [{ mode: "erase" as const, size: 0.05, points: [0.1, 0.5] }], covers: [cover(0.5)] });

  it("a start look the old autosave left unsent, base 0, never beats the server's crop and erases", async () => {
    setSavedEdit("k", startState(), 0, true);
    server.getEdit.mockResolvedValue({ revision: 4, state: theirs });
    const got = await saver().load(false);
    expect(got.state).toEqual(theirs);
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(localEdit("k")).toMatchObject({ base: 4, unsent: false });
    // Also with automatic Richer darks on
    expect(isPlainLook(edit(startState(), { adjust: { brightness: 0, contrast: 0, richerDarks: true } }))).toBe(true);
    expect(meetEdits(startState(), theirs)).toEqual({ state: theirs });
  });
  it("crops with nothing in common, or on a differently turned photo: asked, never the whole photo", () => {
    const opened = base;
    const right = edit(base, { crop: crop(0.85, 0.15) });
    expect(meetSince(opened, right, theirs)).toBeUndefined();
    expect(meetEdits(right, theirs)).toBeUndefined();
    const turned = edit(base, { orient: { rotate: 90, flip: false } });
    expect(meetSince(opened, turned, theirs)).toBeUndefined();
    // Turned here, nothing cropped on either: fine
    const plainThere = edit(base, { covers: [cover(0.5)] });
    expect(meetSince(opened, turned, plainThere)!.state.orient.rotate).toBe(90);
  });
  it("a Tap erase on the other device lives in its cutout version: that version is kept", () => {
    const tapped = edit(theirs, { source: { ...theirs.source, cutoutRevision: 3 } });
    const lighter = edit(base, { adjust: { ...base.adjust, brightness: 0.3 } });
    const met = meetSince(base, lighter, tapped)!;
    expect(met.state.source.cutoutRevision).toBe(3);
    expect(met.state.adjust.brightness).toBe(0.3);
    // A new cutout here too, a different one: asked
    expect(meetSince(base, edit(lighter, { source: { ...base.source, cutoutRevision: 4 } }), tapped)).toBeUndefined();
    // No record of the start: the newer version
    expect(meetEdits(lighter, tapped)!.state.source.cutoutRevision).toBe(3);
  });
  it("two tabs: the other tab hid a part; this one changed nothing and leaves: nothing written over it", async () => {
    setSavedEdit("k", base, 3);
    const tab1 = saver();
    server.getEdit.mockResolvedValue({ revision: 3, state: base });
    await tab1.load();
    const met = vi.fn();
    tab1.onMet = met;
    // Tab 2 hides a part and saves
    setSavedEdit("k", edit(base, { covers: [cover(0.5)] }), 4);
    tab1.save(base);
    await settle();
    expect(localEdit("k")!.state.covers).toHaveLength(1);
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(met).toHaveBeenCalledWith(localEdit("k")!.state, true);
  });
  it("two tabs: this one only turned the photo: turned, and the other tab's hidden part stays", async () => {
    setSavedEdit("k", base, 3);
    const tab1 = saver();
    server.getEdit.mockResolvedValue({ revision: 3, state: base });
    await tab1.load();
    setSavedEdit("k", edit(base, { covers: [cover(0.5)] }), 4);
    server.putEdit.mockResolvedValue(5);
    tab1.save(edit(base, { orient: { rotate: 90, flip: false } }));
    await settle();
    const now = localEdit("k")!;
    expect(now.state.covers).toHaveLength(1);
    expect(now.state.orient.rotate).toBe(90);
    expect(server.putEdit).toHaveBeenCalledWith("id", now.state, 4);
  });
});

describe("a retake in another tab (Arshia's case, the part #143 owns)", () => {
  const cover = (x: number) => ({ x, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" as const });
  const oldPhoto = edit(newEditState(2), { source: { removeBackground: true, originalRevision: 1, cutoutRevision: 2 }, covers: [cover(0.5)], crop: { x: 0.1, y: 0, width: 0.8, height: 1 } });
  const newPhoto = edit(newEditState(5), { source: { removeBackground: true, originalRevision: 4, cutoutRevision: 5 } });

  it("a tab still on the old photo, unchanged: never puts the old hidden parts or look over the new photo", async () => {
    setSavedEdit("k", oldPhoto, 3);
    const tab2 = saver();
    server.getEdit.mockResolvedValue({ revision: 3, state: oldPhoto });
    await tab2.load();
    // Tab 1 retakes: the new photo's copy, written by retake.ts
    setSavedEdit("k", newPhoto, 6);
    tab2.save(oldPhoto);
    await settle();
    expect(localEdit("k")).toEqual({ state: newPhoto, base: 6, unsent: false });
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("a tab still on the old photo, changed: the new photo stays, without the old one's hidden parts", async () => {
    setSavedEdit("k", oldPhoto, 3);
    const tab2 = saver();
    server.getEdit.mockResolvedValue({ revision: 3, state: oldPhoto });
    await tab2.load();
    setSavedEdit("k", newPhoto, 6);
    server.putEdit.mockResolvedValue(7);
    tab2.save(edit(oldPhoto, { adjust: { ...oldPhoto.adjust, brightness: 0.5 } }));
    await settle();
    const now = localEdit("k")!.state;
    expect(now.source.originalRevision).toBe(4);
    expect(now.covers ?? []).toEqual([]);
    expect(now.crop).toEqual(newPhoto.crop);
  });
});

describe("Undo of the first hidden part (the server refuses a lower version)", async () => {
  const { atLeast, COVERS_LOST, meetEdits: meet } = await import("./edits");
  const plain = newEditState(2);
  const solid = { x: 0.2, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" as const };
  const mosaic = { ...solid, x: 0.5, style: "mosaic" as const };
  const brighter = (s: typeof plain) => edit(s, { adjust: { ...s.adjust, brightness: 0.4 } });
  const sent = () => server.putEdit.mock.calls.map(([, state]) => ({ version: state.version, covers: state.covers, brightness: state.adjust.brightness }));
  const steps = async (...states: (typeof plain)[]) => {
    server.putEdit.mockImplementation(async () => server.putEdit.mock.calls.length);
    const s = saver();
    for (const state of states) {
      s.save(state);
      for (let i = 0; i < 5; i++) await settle();
    }
    return s;
  };

  it("of a solid cover: saved as version 2 with no covers, and a later change saves too", async () => {
    const hidden = edit(plain, { covers: [solid] });
    await steps(hidden, plain, brighter(plain));
    expect(sent()).toEqual([
      { version: 2, covers: [solid], brightness: 0 },
      { version: 2, covers: [], brightness: 0 },
      { version: 2, covers: [], brightness: 0.4 },
    ]);
    expect(problems).toEqual([]);
  });
  it("of the first mosaic: saved as version 3", async () => {
    await steps(edit(plain, { covers: [mosaic] }), plain, brighter(plain));
    expect(sent().map((s) => [s.version, s.covers?.length])).toEqual([[3, 1], [3, 0], [3, 0]]);
  });
  it("of a mosaic after a solid cover: version 3, the solid cover kept", async () => {
    const one = edit(plain, { covers: [solid] });
    await steps(one, edit(one, { covers: [solid, mosaic] }), one, brighter(one));
    expect(sent().map((s) => [s.version, s.covers?.length])).toEqual([[2, 1], [3, 2], [3, 1], [3, 1]]);
  });
  it("a refusal that would lose hidden parts is said once and never tried again", async () => {
    vi.useFakeTimers();
    try {
      server.putEdit.mockRejectedValue(new ApiError("covers would be lost", 409, { code: "covers_would_be_lost" }));
      const s = saver();
      s.save(brighter(plain));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(server.putEdit).toHaveBeenCalledTimes(1);
      expect(problems).toEqual([COVERS_LOST]);
      s.save(edit(plain, { adjust: { ...plain.adjust, brightness: 0.8 } }));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(server.putEdit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it("meeting: a copy here at version 1 and the server's version 3 with no covers left sends version 3", () => {
    const server3 = atLeast(plain, 3);
    expect(server3.version).toBe(3);
    const met = meet(brighter(plain), server3);
    expect(met?.state.version).toBe(3);
  });
});

describe("a save refused as out of date (edit_conflict)", async () => {
  const { SIGNED_OUT } = await import("./edits");
  const plain = newEditState(2);
  const solid = { x: 0.2, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" as const };
  const wait = async () => { for (let i = 0; i < 10; i++) await settle(); };

  it("meets the server's copy and saves: both changes kept, no Reload", async () => {
    // Another device hid a part (revision 5); this one changed the light from revision 4
    const there = edit(plain, { covers: [solid] });
    server.getEdit.mockResolvedValue({ revision: 5, state: there });
    server.putEdit.mockRejectedValueOnce(new ApiError("conflict", 409, { code: "edit_conflict" })).mockResolvedValue(6);
    setSavedEdit("k", plain, 4);
    const s = saver();
    s.save(edit(plain, { adjust: { ...plain.adjust, brightness: 0.3 } }));
    await wait();
    expect(problems).toEqual([]);
    expect(server.putEdit).toHaveBeenCalledTimes(2);
    const [, sent, base] = server.putEdit.mock.calls[1];
    expect(base).toBe(5);
    expect(sent.covers).toEqual([solid]);
    expect(sent.adjust.brightness).toBe(0.3);
    expect(localEdit("k")).toMatchObject({ base: 6, unsent: false });
  });
  it("never loops: after 3 refusals in a row it stops and says so", async () => {
    server.getEdit.mockImplementation(async () => ({ revision: 5 + server.getEdit.mock.calls.length, state: plain }));
    server.putEdit.mockRejectedValue(new ApiError("conflict", 409, { code: "edit_conflict" }));
    const s = saver();
    s.save(edit(plain, { adjust: { ...plain.adjust, brightness: 0.3 } }));
    await wait();
    expect(server.putEdit).toHaveBeenCalledTimes(4);
    expect(problems).toEqual(["This photo was changed in another window. Reload the page to continue from there."]);
  });
  it("signed out by the password gate: says so once, and the change waits here to be sent after signing in", async () => {
    vi.useFakeTimers();
    try {
      server.putEdit.mockRejectedValue(new ApiError("unauthorized", 401));
      const s = saver();
      s.save(edit(plain, { adjust: { ...plain.adjust, brightness: 0.3 } }));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(server.putEdit).toHaveBeenCalledTimes(1);
      expect(problems).toEqual([SIGNED_OUT]);
      expect(localEdit("k")?.unsent).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("an editor whose photo was retaken saves nothing more when it closes, not even here", async () => {
  server.putEdit.mockResolvedValue(3);
  const old = saver();
  old.save(bright(0.1));
  await settle();
  old.retire();
  setSavedEdit("k", bright(0.2), 5);
  // What it still has on screen is the old photo's: its hidden parts would land on the new one
  old.save(bright(0.1));
  await settle();
  expect(loadLocalEdit("k")).toEqual(bright(0.2));
  expect(server.putEdit).toHaveBeenCalledTimes(1);
  // The editor that opens on the new photo has its own
  saver().save(bright(0.3));
  await settle();
  expect(server.putEdit).toHaveBeenLastCalledWith("id", bright(0.3), 5);
});

it("retired while its save is on the way: the retake's new copy is never written over", async () => {
  let finish!: (n: number) => void;
  server.putEdit.mockImplementationOnce(() => new Promise((r) => (finish = r)));
  const old = saver();
  const covered = edit(newEditState(2), { covers: [{ x: 0.2, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" }] });
  old.save(covered);
  await settle();
  // The retake: retire, then the new photo's copy
  old.retire();
  const fresh = newEditState(5);
  setSavedEdit("k", fresh, 9);
  finish(4);
  for (let i = 0; i < 5; i++) await settle();
  expect(localEdit("k")).toEqual({ state: fresh, base: 9, unsent: false });
  expect(server.putEdit).toHaveBeenCalledTimes(1);
});

it("a met look the same as the server's, in another field order, isn't sent again", async () => {
  const plain = newEditState(2);
  const there = edit(plain, { covers: [{ x: 0.4, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" }], crop: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 } });
  // The server's copy as JSON with its keys in another order
  const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(there).reverse())));
  server.getEdit.mockResolvedValue({ revision: 2, state: reordered });
  server.putEdit.mockRejectedValueOnce(new ApiError("conflict", 409, { code: "edit_conflict" })).mockResolvedValue(3);
  setSavedEdit("k", plain, 1);
  const s = saver();
  s.save(edit(plain, { covers: [{ x: 0.4, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" }], crop: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 } }));
  for (let i = 0; i < 10; i++) await settle();
  expect(server.putEdit).toHaveBeenCalledTimes(1);
  expect(localEdit("k")).toMatchObject({ base: 2, unsent: false });
});

it("the slowload case: an editor's plain start look refused, met with the other device's edit: nothing sent again", async () => {
  const start = startState();
  const mine = { ...JSON.parse(JSON.stringify(start)), version: 2, crop: { x: 0.2, y: 0.1, width: 0.6, height: 0.8 }, covers: [{ x: 0.4, y: 0.4, width: 0.1, height: 0.05, color: "#14161a" }], adjust: { ...start.adjust, brightness: 0.3 } };
  server.getEdit.mockResolvedValue({ revision: 2, state: mine });
  server.putEdit.mockRejectedValueOnce(new ApiError("conflict", 409, { code: "edit_conflict" })).mockResolvedValue(3);
  setSavedEdit("k", start, 1, true);
  const s = saver();
  void s.send();
  for (let i = 0; i < 10; i++) await settle();
  expect(server.putEdit).toHaveBeenCalledTimes(1);
  expect(localEdit("k")?.unsent).toBe(false);
});

describe("retaken on another device: its edit has no cutout yet", () => {
  const plain = newEditState(1), turned = { rotate: 180 as const, flip: false };
  const retaken = edit(plain, { source: { removeBackground: true, originalRevision: null, cutoutRevision: null } });

  it("a change waiting here never brings the old photo's cutout back", async () => {
    setSavedEdit("k", plain, 3);
    localStorage.setItem("studio.edit.k", JSON.stringify({ state: edit(plain, { orient: turned }), base: 3, unsent: true }));
    server.getEdit.mockResolvedValue({ revision: 4, state: retaken });
    server.putEdit.mockResolvedValue(5);
    const met = await saver().load();
    await settle();
    expect(met.state?.source.cutoutRevision).toBeNull();
    expect(met.state?.orient).toEqual(turned);
    for (const [, sent] of server.putEdit.mock.calls) expect(sent.source.cutoutRevision).toBeNull();
  });
  it("nor does a tap made here since the photo was opened", () => {
    const tapped = edit(plain, { source: { ...plain.source, cutoutRevision: 2 } });
    expect(meetSince(plain, tapped, retaken)?.state.source.cutoutRevision).toBeNull();
  });
  it("the first cutout and a tap on it stay when the photo was opened without one", () => {
    const tapped = edit(plain, { source: { ...plain.source, cutoutRevision: 2 } });
    expect(meetSince(retaken, tapped, edit(retaken, { orient: turned }))?.state.source.cutoutRevision).toBe(2);
  });
});

describe("closed while a save was on its way, right after an Undo", () => {
  const on = (cutout: number) => edit(newEditState(cutout), { adjust: { brightness: 0.2, contrast: 0 } });
  /** The tap's save reaches the server, but the page is gone before its answer. Undone in between. */
  const closed = async () => {
    setSavedEdit("k", on(1), 4);
    server.putEdit.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValue(6);
    const s = await opened();
    s.save(on(2));
    s.save(on(1));
    expect(server.putEdit).toHaveBeenCalledTimes(1);
  };
  /** The page as it opens again: nothing is being sent, what's stored is still there. */
  const opened = async () => {
    vi.resetModules();
    return new (await import("./edits")).EditSaver("k", "id", (p) => problems.push(p));
  };

  it("the Undo stays, and is sent on top of the page's own save", async () => {
    await closed();
    server.getEdit.mockResolvedValue({ revision: 5, state: on(2) });
    const answer = await (await opened()).load();
    await settle();
    expect(answer).toEqual({ failed: false });
    expect(loadLocalEdit("k")?.source.cutoutRevision).toBe(1);
    expect(server.putEdit).toHaveBeenLastCalledWith("id", on(1), 5);
    expect(localEdit("k")).toMatchObject({ base: 6, unsent: false });
  });

  it("the same when the save is refused as out of date", async () => {
    await closed();
    const again = await opened();
    const { ApiError: Refused } = await import("../lib/http"); // the opened page's own
    server.putEdit.mockReset();
    server.putEdit.mockRejectedValueOnce(new Refused("changed", 409, { code: "edit_conflict" })).mockResolvedValue(6);
    server.getEdit.mockResolvedValue({ revision: 5, state: on(2) });
    await again.send();
    await settle();
    await settle();
    expect(server.putEdit).toHaveBeenLastCalledWith("id", on(1), 5);
    expect(loadLocalEdit("k")?.source.cutoutRevision).toBe(1);
  });

  it("another device's save still meets this one, and the newer cutout is used", async () => {
    await closed();
    server.getEdit.mockResolvedValue({ revision: 5, state: edit(on(3), { adjust: { brightness: 0.5, contrast: 0 } }) });
    const answer = await (await opened()).load();
    expect(answer.state?.source.cutoutRevision).toBe(3);
    expect(answer.note).toBe(COMBINED);
  });
});

describe("the server corrected the cutout: retaken on another device", async () => {
  const { onOtherOriginal } = await import("./edits");
  const on = (cutout: number, brightness = 0) => edit(newEditState(cutout), { adjust: { ...newEditState(cutout).adjust, brightness } });
  const told = vi.fn();
  beforeEach(() => {
    told.mockReset();
    onOtherOriginal(told);
  });

  it("takes the right number and revision, says nothing and doesn't send again", async () => {
    server.putEdit.mockResolvedValueOnce({ revision: 8, source: { cutoutRevision: 4 } });
    saver().save(on(1, 0.3));
    await settle();
    expect(localEdit("k")).toEqual({ state: on(4, 0.3), base: 8, unsent: false });
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledExactlyOnceWith("k");
    expect(problems).toEqual([]);
  });
  it("the editor still on the old cutout keeps its changes, never the old number", async () => {
    server.putEdit.mockResolvedValueOnce({ revision: 8, source: { cutoutRevision: 4 } }).mockResolvedValue(9);
    const s = saver();
    s.save(on(1, 0.3));
    await settle();
    s.save(on(1, 0.3));
    await settle();
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    s.save(on(1, 0.5));
    await settle();
    expect(server.putEdit).toHaveBeenLastCalledWith("id", on(4, 0.5), 8);
    expect(localEdit("k")).toEqual({ state: on(4, 0.5), base: 9, unsent: false });
  });
  it("a change made while it was on its way goes with the right number", async () => {
    let answer = (_a: unknown) => {};
    server.putEdit.mockImplementationOnce(() => new Promise((r) => (answer = r))).mockResolvedValue(9);
    const s = saver();
    s.save(on(1, 0.3));
    s.save(on(1, 0.6));
    answer({ revision: 8, source: { cutoutRevision: 4 } });
    await settle();
    expect(server.putEdit).toHaveBeenLastCalledWith("id", on(4, 0.6), 8);
  });
  it("no cutout yet: none is kept", async () => {
    server.putEdit.mockResolvedValueOnce({ revision: 8, source: { cutoutRevision: null } });
    expect(await saverWith(on(1, 0.3)).flush()).toBe(8);
    expect(localEdit("k")?.state.source.cutoutRevision).toBeNull();
    expect(told).toHaveBeenCalledOnce();
  });
  it("a retake undone elsewhere: the higher number of the other photo never wins again, also when joined", async () => {
    server.putEdit.mockResolvedValueOnce({ revision: 8, source: { cutoutRevision: 3 } })
      .mockRejectedValueOnce(new ApiError("changed", 409, { code: "edit_conflict" })).mockResolvedValue(11);
    const s = saver();
    s.save(on(6, 0.3)); // a tap on the retaken photo
    await settle();
    server.getEdit.mockResolvedValue({ revision: 10, state: on(3, 0.1) });
    s.save(on(6, 0.5));
    for (let i = 0; i < 5; i++) await settle();
    expect(server.putEdit).toHaveBeenLastCalledWith("id", on(3, 0.5), 10);
    expect(localEdit("k")).toEqual({ state: on(3, 0.5), base: 11, unsent: false });
  });
  it("another cutout came with the server's edit: asked whether it's another original", async () => {
    setSavedEdit("k", on(9, 0.3), 4);
    server.getEdit.mockResolvedValue({ revision: 5, state: on(7, 0.3) });
    await saver().load();
    expect(told).toHaveBeenCalledExactlyOnceWith("k", { from: 9, to: 7 });
    told.mockReset();
    setSavedEdit("k", on(9, 0.3), 4);
    localStorage.setItem("studio.edit.k", JSON.stringify({ state: on(9, 0.5), base: 4, unsent: true, cut: 9 }));
    server.putEdit.mockRejectedValueOnce(new ApiError("changed", 409, { code: "edit_conflict" })).mockResolvedValue(6);
    await saver().send();
    await settle();
    expect(told).toHaveBeenCalledExactlyOnceWith("k", { from: 9, to: 7 });
  });
  it("no cutout yet, then the new one: joined with it, never with the old number", async () => {
    server.putEdit.mockResolvedValueOnce({ revision: 8, source: { cutoutRevision: null } })
      .mockRejectedValueOnce(new ApiError("changed", 409, { code: "edit_conflict" })).mockResolvedValue(11);
    const s = saver();
    s.save(on(1, 0.3));
    await settle();
    server.getEdit.mockResolvedValue({ revision: 10, state: on(4, 0.1) });
    s.save(on(1, 0.5));
    for (let i = 0; i < 5; i++) await settle();
    expect(localEdit("k")?.state.source.cutoutRevision).toBe(4);
  });
  it("only the original's number was of the other one: the cutout stays", async () => {
    server.putEdit.mockResolvedValueOnce({ revision: 8, source: { originalRevision: null } });
    await saverWith(edit(on(4, 0.3), { source: { removeBackground: true, originalRevision: 2, cutoutRevision: 4 } })).flush();
    expect(localEdit("k")).toEqual({ state: on(4, 0.3), base: 8, unsent: false });
  });
  function saverWith(state: EditState) {
    localStorage.setItem("studio.edit.k", JSON.stringify({ state, base: 7, unsent: true }));
    return saver();
  }
});

describe("a tap undone on another device while a change waits here", () => {
  const on = (cutout: number, brightness = 0) => edit(newEditState(cutout), { adjust: { ...newEditState(cutout).adjust, brightness } });
  /** Here on cutout 3, as on the server at revision 4; then changed offline. */
  const waiting = async (next: EditState) => {
    setSavedEdit("k", on(3), 4);
    server.putEdit.mockRejectedValueOnce(new ApiError("offline", 0)).mockResolvedValue(6);
    server.getEdit.mockResolvedValue({ revision: 4, state: on(3) });
    const s = saver();
    await s.load();
    s.save(next);
    await settle();
    expect(localEdit("k")).toMatchObject({ state: next, base: 4, unsent: true });
  };

  it("another change here: the Undo stays, and so does the change", async () => {
    await waiting(on(3, 0.3));
    server.getEdit.mockResolvedValue({ revision: 5, state: on(1) });
    expect((await saver().load()).state).toMatchObject({ source: { cutoutRevision: 1 }, adjust: { brightness: 0.3 } });
  });
  it("undone here and something else changed there: the Undo here stays", async () => {
    await waiting(on(1));
    server.getEdit.mockResolvedValue({ revision: 5, state: on(3, 0.3) });
    expect((await saver().load()).state?.source.cutoutRevision).toBe(1);
  });
  it("a new tap here stays, also when the save is refused as out of date", async () => {
    await waiting(on(4));
    server.getEdit.mockResolvedValue({ revision: 5, state: on(3, 0.3) });
    server.putEdit.mockReset();
    server.putEdit.mockRejectedValueOnce(new ApiError("changed", 409, { code: "edit_conflict" })).mockResolvedValue(6);
    await saver().send();
    await settle();
    expect(localEdit("k")?.state.source.cutoutRevision).toBe(4);
  });
  it("both changed it, or a copy from before this was noted: the newer one, as before", async () => {
    await waiting(on(4));
    server.getEdit.mockResolvedValue({ revision: 5, state: on(1) });
    expect((await saver().load()).state?.source.cutoutRevision).toBe(4);
    localStorage.setItem("studio.edit.k", JSON.stringify({ state: on(3, 0.3), base: 4, unsent: true }));
    expect((await saver().load()).state?.source.cutoutRevision).toBe(3);
  });
});
