import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditState, type EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { EDGE_PAUSE_MS } from "./edge";
import { runHook } from "./hookRunner";
import { BUSY_NOW, BUSY_PAUSE_MS } from "./lowMemory";
import { useEdge } from "./useEdge";
import { useItemBox } from "./useItemBox";
import { useTaps } from "./useTaps";

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("./hookRunner")).hooks }));
const server = vi.hoisted(() => ({ select: vi.fn(), applyArea: vi.fn(), sendBox: vi.fn(), refineEdge: vi.fn() }));
vi.mock("./select", async (actual) => ({ ...(await actual<object>()), select: server.select, applyArea: server.applyArea, prepare: async () => ({ status: "ready" }), checkAround: async () => [] }));
vi.mock("./itemBoxServer", async (actual) => ({ ...(await actual<object>()), sendBox: server.sendBox, fetchBoxes: async () => ({}) }));
vi.mock("./edge", async (actual) => ({ ...(await actual<object>()), refineEdge: server.refineEdge }));
vi.mock("./pictures", () => ({ PREVIEW_SIDE: 1600, loadPicture: () => Promise.reject(new Error("no pictures here")) }));
vi.mock("./edits", () => ({ EditSaver: class { save() {} }, loadLocalEdit: () => undefined }));

const short = () => Promise.reject(new ApiError("Not enough memory.", 503, { code: "low_memory" }));
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let state: EditState;
let edits: EditState[];
const undone = { current: 0 };
const base = () => ({
  imageId: "img", state, undone, onEnd: () => {},
  onEdit: (next: EditState) => {
    state = next;
    edits.push(next);
  },
});
const onCutout = (revision: number) => {
  state = { ...state, source: { ...state.source, cutoutRevision: revision } };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("localStorage", { getItem: () => "1", setItem: () => {}, removeItem: () => {} });
  Object.values(server).forEach((f) => f.mockReset());
  edits = [];
  state = newEditState();
  onCutout(5);
  state.source.removeBackground = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a tap while the server is short of memory", () => {
  const area = { mask: "", box: [0, 0, 1, 1], share: 0.1 };
  const start = async () => {
    let ids = 0;
    server.select.mockImplementation(async () => ({ selection_id: `s${++ids}`, areas: [area], suggested: 0 }));
    const hook = runHook(() => useTaps({ ...base(), photoKey: "k", active: true, onUndo: () => {}, onHistory: () => {} }));
    await later(10);
    hook.now.tap({ at: [0.5, 0.5], visible: false });
    await later(10);
    expect(hook.now.note?.kind).toBe("ask-add");
    return hook;
  };
  it("the same tap goes again by itself, once in the result, and it only looks like working", async () => {
    const hook = await start();
    server.applyArea.mockImplementationOnce(short).mockImplementationOnce(short).mockResolvedValue({ revision: 6, added: true });
    void hook.now.confirm();
    for (const _ of [1, 2]) {
      await later(BUSY_PAUSE_MS - 100);
      expect(hook.now.note?.kind).toBe("finding");
    }
    await later(1000);
    expect(server.applyArea).toHaveBeenCalledTimes(3);
    expect(new Set(server.applyArea.mock.calls.map((c) => JSON.stringify(c))).size).toBe(1);
    expect(edits.map((e) => e.source.cutoutRevision)).toEqual([6]);
    expect(hook.now.note?.kind).toBe("added");
  });
  it("still busy after that: says so, and Try again sends the same tap", async () => {
    const hook = await start();
    server.applyArea.mockImplementation(short);
    void hook.now.confirm();
    await later(60_000);
    expect(server.applyArea).toHaveBeenCalledTimes(4);
    const note = hook.now.note;
    expect(note).toMatchObject({ kind: "problem", message: BUSY_NOW });
    expect(hook.now.asking).toBe(true);
    server.applyArea.mockResolvedValue({ revision: 6, added: true });
    if (note?.kind === "problem") note.again!();
    await later(10);
    expect(server.applyArea.mock.calls[4]).toEqual(server.applyArea.mock.calls[0]);
    expect(edits).toHaveLength(1);
  });
  it.each([
    ["an Undo", () => void undone.current++],
    ["another cutout", () => onCutout(4)],
  ])("%s while it waits: not sent again, nothing said", async (_, act) => {
    const hook = await start();
    server.applyArea.mockImplementation(short);
    void hook.now.confirm();
    await later(1000);
    act();
    hook.again();
    await later(60_000);
    expect(server.applyArea).toHaveBeenCalledTimes(1);
    expect(edits).toEqual([]);
    expect([hook.now.note, hook.now.asking]).toEqual([null, false]);
  });
  it("the photo left: not sent again", async () => {
    const hook = await start();
    server.applyArea.mockImplementation(short);
    void hook.now.confirm();
    await later(1000);
    hook.leave();
    await later(60_000);
    expect(server.applyArea).toHaveBeenCalledTimes(1);
  });
  it("only another mode chosen: it was confirmed, so it still counts", async () => {
    const hook = await start();
    server.applyArea.mockImplementationOnce(short).mockResolvedValue({ revision: 6, added: true });
    void hook.now.confirm();
    await later(1000);
    hook.now.dropQuestion();
    await later(BUSY_PAUSE_MS);
    expect(edits.map((e) => e.source.cutoutRevision)).toEqual([6]);
  });
  it("a second tap waits for the first, so they keep their order", async () => {
    const hook = await start();
    server.applyArea.mockImplementationOnce(short).mockResolvedValue({ revision: 6, added: true });
    void hook.now.confirm();
    await later(1000);
    hook.now.tap({ at: [0.2, 0.2], visible: false });
    await later(1000);
    expect(server.select).toHaveBeenCalledTimes(1);
    await later(BUSY_PAUSE_MS);
    expect(server.select).toHaveBeenCalledTimes(2);
    expect(server.select.mock.calls[1][1].revision).toBe(6);
  });
});

describe("the box while the server is short of memory", () => {
  const box = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  const start = () => {
    const hook = runHook(() => useItemBox({ ...base(), first: { 5: null }, active: true }));
    hook.now.open();
    hook.now.move(box);
    return hook;
  };
  it("goes again by itself, without a message", async () => {
    const hook = start();
    server.sendBox.mockImplementationOnce(short).mockImplementationOnce(short).mockResolvedValue({ revision: 6 });
    hook.now.use();
    await later(BUSY_PAUSE_MS + 100);
    expect([hook.now.working, hook.now.problem]).toEqual([true, undefined]);
    await later(BUSY_PAUSE_MS);
    expect(server.sendBox).toHaveBeenCalledTimes(3);
    expect(edits.map((e) => e.source.cutoutRevision)).toEqual([6]);
    expect([hook.now.working, hook.now.draft]).toEqual([false, undefined]);
  });
  it("an edge finished meanwhile: the seller's box goes on that cutout", async () => {
    const hook = start();
    server.sendBox.mockImplementationOnce(short).mockResolvedValue({ revision: 8 });
    hook.now.use();
    await later(1000);
    onCutout(7);
    hook.again();
    await later(BUSY_PAUSE_MS);
    expect(server.sendBox.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([[box, 5, 5], [box, 7, 7]]);
    expect(state.source.cutoutRevision).toBe(8);
  });
  it("an Undo while it waits: dropped, nothing said", async () => {
    const hook = start();
    server.sendBox.mockImplementation(short);
    hook.now.use();
    await later(1000);
    undone.current++;
    await later(60_000);
    expect(server.sendBox).toHaveBeenCalledTimes(1);
    expect([hook.now.working, hook.now.problem, hook.now.draft]).toEqual([false, undefined, undefined]);
    expect(edits).toEqual([]);
  });
});

describe("edge strokes while the server is short of memory", () => {
  const start = () => {
    const hook = runHook(() => useEdge({ ...base(), photoKey: "k", photo: { width: 1000, height: 1000 }, autoBackdrop: "light" }));
    hook.now.addBand([[0.4, 0.5], [0.6, 0.5]]);
    return hook;
  };
  const done = { job_id: "j", state: "done", revision: 6, base_revision: 5, changed: 0.1, method: "refine" };
  const sent = () => server.refineEdge.mock.calls.map((c) => [c[1].revision, c[1].strokes[0].points[0][0]]);
  it("the same stroke goes again by itself; one painted meanwhile comes after it, on its result", async () => {
    const hook = start();
    server.refineEdge.mockImplementationOnce(short).mockImplementationOnce(short).mockResolvedValueOnce(done).mockResolvedValue({ job_id: "j", state: "undecided" });
    await later(EDGE_PAUSE_MS + 1000);
    expect(hook.now.phase.kind).toBe("running");
    hook.now.addBand([[0.1, 0.5], [0.3, 0.5]]);
    await later(BUSY_PAUSE_MS);
    expect(hook.now.phase.kind).toBe("running");
    await later(BUSY_PAUSE_MS + EDGE_PAUSE_MS + 4000);
    expect(sent()).toEqual([[5, 400], [5, 400], [5, 400], [6, 100]]);
    expect(edits.map((e) => e.source.cutoutRevision)).toEqual([6]);
  });
  it("an Undo while it waits: the stroke is gone", async () => {
    const hook = start();
    server.refineEdge.mockImplementation(short);
    await later(EDGE_PAUSE_MS + 1000);
    undone.current++;
    await later(60_000);
    expect(server.refineEdge).toHaveBeenCalledTimes(1);
    expect([hook.now.phase.kind, hook.now.bands]).toEqual(["idle", []]);
  });
  it("still busy after that: the strokes are kept, and only Try again sends them", async () => {
    const hook = start();
    server.refineEdge.mockImplementation(short);
    await later(120_000);
    expect(server.refineEdge).toHaveBeenCalledTimes(4);
    expect(hook.now.phase).toEqual({ kind: "problem", text: `${BUSY_NOW} Your strokes are kept.` });
    expect(hook.now.bands).toHaveLength(1);
  });
});
