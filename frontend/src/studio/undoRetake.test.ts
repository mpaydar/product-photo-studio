import { expect, it, vi } from "vitest";
import { newEditState } from "../editor/editState";

vi.stubGlobal("window", { addEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
const server = vi.hoisted(() => ({ undoReplace: vi.fn(), setOriginalStamp: vi.fn(), queueCutout: vi.fn(), stopCutout: vi.fn() }));
vi.mock("./server", async (real) => ({ ...(await real<object>()), ...server }));
const { undoRetake } = await import("./retake");
const { usePhotos } = await import("./photos");
const { localEdit, setSavedEdit, startState } = await import("./edits");

it("a photo first edited after its retake: Undo leaves nothing of the new photo's look, and the next save names the server's revision", async () => {
  usePhotos.setState({ photos: [{ key: "k", name: "a", imageId: "id", status: "ready", picture: 2 }] });
  setSavedEdit("k", newEditState(3), 4, false, 2);
  server.undoReplace.mockResolvedValue({ edit: { revision: 5, state: null }, picture: 0, width: 10, height: 10, collages: [] });
  await undoRetake("k", null);
  expect(localEdit("k")).toEqual({ state: startState(), base: 5, unsent: false, picture: 0 });
});
