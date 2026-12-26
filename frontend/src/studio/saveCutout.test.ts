import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newEditState, type EditState } from "../editor/editState";
import { change, startHistory, undo } from "../lib/history";
import { runHook } from "./hookRunner.testutil";
import { useSaveCutout } from "./saveCutout";
import { EditSaver, localEdit, setSavedEdit } from "./edits";

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("./hookRunner.testutil")).hooks }));
const server = vi.hoisted(() => ({ getEdit: vi.fn(), putEdit: vi.fn() }));
vi.mock("./server", () => server);

const settle = () => new Promise((r) => setTimeout(r, 0));
const on = (cutout: number): EditState => ({ ...newEditState(cutout), adjust: { ...newEditState(cutout).adjust, brightness: 0.2 } });
/** An editor on cutout 1 of a real saver, with nothing waiting for its 0.6 s. */
const open = async () => {
  setSavedEdit("k", on(1), 4);
  server.getEdit.mockResolvedValue({ revision: 4, state: on(1) });
  let revision = 4;
  server.putEdit.mockImplementation(async () => ++revision);
  const saver = new EditSaver("k", "id", () => {});
  await saver.load();
  const editor = { history: startHistory(on(1)) };
  const hook = runHook(() => useSaveCutout(editor.history.present, (state) => saver.save(state)));
  await settle();
  return { editor, hook };
};
const sent = () => server.putEdit.mock.calls.map(([, state]) => state.source.cutoutRevision);

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  server.putEdit.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

it("an applied answer is saved at once, with the answer in it", async () => {
  const { editor, hook } = await open();
  editor.history = change(editor.history, on(2));
  hook.again();
  expect(localEdit("k")?.state).toEqual(on(2));
  expect(sent()).toEqual([2]);
});

it("an Undo right after it stays undone", async () => {
  const { editor, hook } = await open();
  editor.history = change(editor.history, on(2));
  hook.again();
  editor.history = undo(editor.history);
  hook.again();
  await settle();
  await settle();
  expect(sent()).toEqual([2, 1]);
  expect(localEdit("k")).toMatchObject({ state: on(1), unsent: false });
});

it("opening saves nothing, and other changes wait as before", async () => {
  const { editor, hook } = await open();
  editor.history = change(editor.history, { ...on(1), adjust: { ...on(1).adjust, brightness: 0.5 } });
  hook.again();
  await settle();
  expect(sent()).toEqual([]);
});
