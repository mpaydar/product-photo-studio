import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newEditState, readEditState } from "../editor/editState";
import { localEdit, setSavedEdit } from "../studio/edits";
import { freshenEdits } from "./freshen";

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

const plain = readEditState(newEditState(5));
const hidden = readEditState({ ...newEditState(5), covers: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.1, color: "#14161a" }] });

it("takes a newer edit from the server", async () => {
  setSavedEdit("k", plain, 4);
  await freshenEdits([{ key: "k", imageId: "i" }], async () => ({ revision: 5, state: hidden }) as never);
  expect(localEdit("k")!.state.covers ?? []).toHaveLength(1);
});

it("an answer read before this browser's save, but arriving after it, never replaces what was hidden here", async () => {
  setSavedEdit("k", hidden, 4, true);
  await freshenEdits([{ key: "k", imageId: "i" }], async () => {
    setSavedEdit("k", hidden, 5);
    return { revision: 4, state: plain } as never;
  });
  expect(localEdit("k")!.state.covers ?? []).toHaveLength(1);
});

// The server's own edit after a retake (library.py _keep_look): covers emptied, the source only removeBackground
const resetByRetake = { ...JSON.parse(JSON.stringify(newEditState(5))), covers: [], brush: [], source: { removeBackground: true } };

it("retaken on another device: the server's edit is taken, with none of the old photo's covers, even with changes here", async () => {
  for (const unsent of [false, true]) {
    setSavedEdit("k", hidden, 4, unsent);
    expect(await freshenEdits([{ key: "k", imageId: "i" }], async () => ({ revision: 5, state: resetByRetake }) as never), `unsent ${unsent}`).toEqual(["k"]);
    expect(localEdit("k")!.state.covers ?? []).toHaveLength(0);
  }
});

it("retaken on this device: its new covers, not sent yet, stay", async () => {
  setSavedEdit("k", hidden, 5, true);
  expect(await freshenEdits([{ key: "k", imageId: "i" }], async () => ({ revision: 5, state: resetByRetake }) as never)).toEqual([]);
  expect(localEdit("k")!.state.covers ?? []).toHaveLength(1);
});

it("a photo the server says is gone (404) was answered: not counted as unchecked", async () => {
  const { ApiError } = await import("../lib/http");
  setSavedEdit("k", hidden, 4);
  const unasked: string[] = [];
  await freshenEdits([{ key: "k", imageId: "i" }], async () => { throw new ApiError("Not found.", 404); }, unasked);
  expect(unasked).toEqual([]);
  await freshenEdits([{ key: "k", imageId: "i" }], async () => { throw new ApiError("Can't reach the server.", 0); }, unasked);
  expect(unasked).toEqual(["k"]);
  expect(localEdit("k")!.state.covers ?? []).toHaveLength(1);
});
