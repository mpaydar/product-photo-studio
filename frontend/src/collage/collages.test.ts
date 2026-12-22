import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PictureState } from "./pictureState";

let store: Record<string, string>;
const server = vi.fn();
let limit: number;

beforeEach(() => {
  store = {};
  limit = Infinity;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new DOMException("full", "QuotaExceededError");
      store[k] = v;
    },
    removeItem: (k: string) => delete store[k],
  });
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("fetch", server);
  server.mockReset();
  server.mockRejectedValue(new TypeError("offline"));
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

const picture = (imageId: string) => ({ version: 1, kind: "layout", layers: [{ id: "a", photo: { imageId }, frame: { x: 0, y: 0, width: 1, height: 1 } }] }) as unknown as PictureState;
const saved = () => JSON.parse(store["studio.collages"]) as { key: string; thumb?: string; picture?: { version: number } }[];

it("keeps a collage made by a newer app when another one changes", async () => {
  store["studio.collages"] = JSON.stringify([
    { key: "newer", picture: { version: 2, layers: [] }, updatedAt: 1 },
    { key: "mine", picture: picture("p1"), updatedAt: 2 },
  ]);
  const { useCollages } = await import("./collages");
  expect(useCollages.getState().collages.map((c) => c.key)).toEqual(["mine"]);
  useCollages.getState().update("mine", picture("p2"));
  expect(saved().map((c) => c.key).sort()).toEqual(["mine", "newer"]);
  expect(saved().find((c) => c.key === "newer")!.picture!.version).toBe(2);
  expect(useCollages.getState().full).toBe(false);
});

it("drops other collages' thumbnails when storage is full", async () => {
  const big = "x".repeat(5000);
  store["studio.collages"] = JSON.stringify([
    { key: "old", picture: picture("p1"), thumb: big, updatedAt: 1 },
    { key: "mine", picture: picture("p2"), thumb: "small", updatedAt: 2 },
  ]);
  limit = 4000;
  const { useCollages } = await import("./collages");
  useCollages.getState().update("mine", picture("p3"));
  expect(useCollages.getState().full).toBe(false);
  expect(saved().find((c) => c.key === "old")!.thumb).toBeUndefined();
  expect(saved().find((c) => c.key === "mine")!.thumb).toBe("small");
});

it("says so when a change can't be kept, and the collage still works", async () => {
  store["studio.collages"] = JSON.stringify([{ key: "mine", picture: picture("p1"), updatedAt: 1 }]);
  limit = 10;
  const { useCollages } = await import("./collages");
  useCollages.getState().update("mine", picture("p2"));
  expect(useCollages.getState().full).toBe(true);
  expect(useCollages.getState().collages[0].picture!.layers[0].photo.imageId).toBe("p2");
  limit = Infinity;
  useCollages.getState().update("mine", picture("p3"));
  expect(useCollages.getState().full).toBe(false);
});

it("a retake drops the photo's cutout, strokes and covers in collages, and Undo brings them back", async () => {
  const { useCollages } = await import("./collages");
  const { newEditState } = await import("../editor/editState");
  const edit = { ...newEditState(7), version: 2, covers: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.2, color: "#000000" }], crop: { x: 0.1, y: 0, width: 0.8, height: 1 } };
  const withEdit = (imageId: string) => ({ ...picture(imageId), layers: [{ ...picture(imageId).layers[0], edit }] }) as unknown as PictureState;
  store["studio.collages"] = JSON.stringify([{ key: "c1", picture: withEdit("p1"), updatedAt: 1 }, { key: "c2", picture: withEdit("other"), updatedAt: 1 }]);
  vi.resetModules();
  const fresh = (await import("./collages")).useCollages;
  void useCollages;
  const layer = (key: string) => fresh.getState().collages.find((c) => c.key === key)!.picture!.layers[0].edit;
  const before = layer("c1");
  expect(before.source.cutoutRevision).toBe(7);
  expect(fresh.getState().retake("p1", Date.now() + 1000)).toEqual({ collages: ["c1"], coversDropped: before.covers?.length ?? 0 });
  expect(layer("c1").source.cutoutRevision).toBeNull();
  expect(layer("c1").covers ?? []).toEqual([]);
  expect(layer("c1").crop).toEqual(before.crop);
  expect(layer("c2").source.cutoutRevision).toBe(7);
  fresh.getState().undoRetake("p1");
  expect(layer("c1")).toEqual(before);
});

// Earlier tests' stores keep sending their own collages; only this test's requests count
const mine = () => server.mock.calls.filter((c) => String(c[1]?.body ?? "").includes("sync-"));
/** Answers this test's requests in turn; anything else stays offline. */
const reply = (...answers: (() => Promise<Response>)[]) =>
  server.mockImplementation((_url: string, init?: RequestInit) =>
    String(init?.body ?? "").includes("sync-") ? (answers.length > 1 ? answers.shift()! : answers[0])() : Promise.reject(new TypeError("offline")));
const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

it("saves a changed collage on the server, then only its changes, with the revision", async () => {
  vi.useFakeTimers();
  const { useCollages, SYNC_MS } = await import("./collages");
  const key = useCollages.getState().start(["p1"]);
  reply(() => answer({ id: "s1", revision: 1 }, 201), () => answer({ id: "s1", revision: 2 }));
  useCollages.getState().update(key, picture("sync-1"));
  await vi.advanceTimersByTimeAsync(SYNC_MS + 10);
  expect(mine()).toHaveLength(1);
  expect(mine()[0][0]).toBe("/api/collages");
  let c = useCollages.getState().collages.find((x) => x.key === key)!;
  expect(c).toMatchObject({ serverId: "s1", revision: 1, unsent: false });
  useCollages.getState().update(key, picture("sync-2"));
  await vi.advanceTimersByTimeAsync(SYNC_MS + 10);
  expect(mine()[1][0]).toBe("/api/collages/s1");
  expect(JSON.parse(mine()[1][1].body).base_revision).toBe(1);
  c = useCollages.getState().collages.find((x) => x.key === key)!;
  expect(c.revision).toBe(2);
  vi.useRealTimers();
});

it("keeps a refused collage here, says why, and doesn't send it again", async () => {
  vi.useFakeTimers();
  const { useCollages, SYNC_MS } = await import("./collages");
  const key = useCollages.getState().start(["p1"]);
  reply(() => answer({ error: { code: "not_found", message: "Not found." } }, 404));
  useCollages.getState().update(key, picture("sync-1"));
  await vi.advanceTimersByTimeAsync(SYNC_MS * 10);
  expect(mine()).toHaveLength(1);
  expect(useCollages.getState().collages.find((x) => x.key === key)!.serverProblem).toBeTruthy();
  vi.useRealTimers();
});
