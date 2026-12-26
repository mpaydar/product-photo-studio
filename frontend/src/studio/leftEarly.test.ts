import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditState, type EditState } from "../editor/editState";
import { openEditor } from "./afterLeaving";
import { runHook } from "./hookRunner.testutil";
import { useTaps } from "./useTaps";

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("./hookRunner.testutil")).hooks }));
const server = vi.hoisted(() => ({ select: vi.fn(), applyArea: vi.fn() }));
vi.mock("./select", async (actual) => ({ ...(await actual<object>()), ...server, prepare: async () => ({ status: "ready" }), checkAround: async () => [] }));
/** The photo's saved edit, as the editor left it. */
const stored = vi.hoisted(() => ({ edit: undefined as unknown, saves: [] as unknown[] }));
vi.mock("./edits", () => ({
  EditSaver: class { save(next: unknown) { stored.edit = next; stored.saves.push(next); } },
  loadLocalEdit: () => stored.edit,
}));

const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const on = (cutout: number | null): EditState => newEditState(cutout ?? undefined);
const saved = () => (stored.edit as EditState | undefined)?.source.cutoutRevision;
let state: EditState;
let edits: number[];
const props = () => ({
  photoKey: "k", imageId: "img", state, active: true, onEnd: () => {}, onUndo: () => {}, onHistory: () => {},
  onEdit: (next: EditState) => {
    state = next;
    edits.push(next.source.cutoutRevision!);
  },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", { getItem: () => "1", setItem: () => {}, removeItem: () => {} });
  edits = [];
  stored.saves = [];
  stored.edit = state = on(5);
  let revision = 5;
  server.select.mockReset().mockImplementation(async () => ({ selection_id: "s", areas: [{ mask: "", box: { x: 0, y: 0, width: 1, height: 1 }, share: 0.1 }], suggested: 0 }));
  // Each takes 3 s and makes the next cutout
  server.applyArea.mockReset().mockImplementation(() => new Promise((r) => setTimeout(() => r({ revision: ++revision, added: true }), 3000)));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Confirmed, and still on its way. */
const tapped = async (visible = false, points: [number, number][] = [[0.5, 0.5]]) => {
  const hook = runHook(() => useTaps(props()));
  await later(10);
  for (const at of points) {
    hook.now.tap({ at, visible });
    await later(10);
  }
  void hook.now.confirm();
  await later(100);
  expect(server.applyArea).toHaveBeenCalledTimes(1);
  return hook;
};

describe("the photo is left before a confirmed tap's answer", () => {
  it.each([["brought back", false], ["removed", true]])("%s: into the saved edit, once", async (_, visible) => {
    (await tapped(visible)).leave();
    await later(5000);
    expect(saved()).toBe(6);
    expect(stored.saves).toHaveLength(1);
    expect(edits).toEqual([]);
  });

  it("several taps confirmed together: all of them", async () => {
    (await tapped(true, [[0.2, 0.2], [0.8, 0.8]])).leave();
    await later(10_000);
    expect(server.applyArea).toHaveBeenCalledTimes(2);
    expect(saved()).toBe(7);
  });

  it("not when the saved edit went on to another cutout: undone, retaken, deleted or changed elsewhere", async () => {
    for (const now of [on(4), on(9), on(null), undefined]) {
      server.applyArea.mockClear();
      stored.edit = state = on(5);
      const hook = await tapped();
      hook.leave();
      stored.edit = now;
      await later(5000);
      expect(stored.saves).toEqual([]);
      expect(stored.edit).toBe(now);
    }
  });

  it("the photo is open again: into that editor, as a step there", async () => {
    (await tapped()).leave();
    const taken: number[] = [];
    let there = on(5);
    const close = openEditor("k", { state: () => there, apply: (next) => { there = next; taken.push(next.source.cutoutRevision!); } });
    await later(5000);
    close();
    expect(taken).toEqual([6]);
    expect(stored.saves).toEqual([]);
  });

  it("still open: as ever, nothing is saved from here", async () => {
    await tapped();
    await later(5000);
    expect(edits).toEqual([6]);
    expect(stored.saves).toEqual([]);
  });
});
