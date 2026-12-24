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

it("a retaken photo is checked for serial numbers again, and Undo puts back what was known", async () => {
  store["studio.collages"] = JSON.stringify([
    { key: "c1", picture: { ...picture("p1"), design: { serials: {} } }, updatedAt: 1 }, { key: "c2", picture: { ...picture("p1"), design: {} }, updatedAt: 1 }]);
  vi.resetModules();
  const fresh = (await import("./collages")).useCollages;
  const serials = (key: string) => (fresh.getState().collages.find((c) => c.key === key)!.picture!.design as { serials?: object }).serials;
  const id = fresh.getState().collages[0].picture!.layers[0].id;
  fresh.getState().retake("p1", Date.now() + 1000);
  expect(serials("c1")).toEqual({ [id]: "wait" });
  // Made before the check: opened, it isn't known to be checked at all
  expect(serials("c2")).toBeUndefined();
  fresh.getState().undoRetake("p1");
  expect(serials("c1")).toEqual({});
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

it("takes a photo out of its collages for good, and carries on after a failure", async () => {
  const { newEditState } = await import("../editor/editState");
  const layer = (id: string, imageId: string) => ({ id, photo: { imageId, batchId: null }, kind: "photo", frame: { x: 0, y: 0, width: 0.5, height: 0.5 }, edit: newEditState(null) });
  const collage = (...ids: string[]) => ({ version: 1, kind: "layout", layers: ids.map((x, i) => layer(`l${i}`, x)) });
  store["studio.collages"] = JSON.stringify([
    { key: "three", picture: collage("out-1", "b", "c"), serverId: "s3", revision: 4, updatedAt: 2 },
    { key: "two", picture: collage("out-1", "d"), serverId: "s2", revision: 1, updatedAt: 1 },
    { key: "other", picture: collage("e", "f"), serverId: "s9", revision: 1, updatedAt: 1 },
  ]);
  let online = false;
  server.mockImplementation((url: string, init?: RequestInit) => {
    if (!online) return Promise.reject(new TypeError("offline"));
    if (url.endsWith("/s2") && init?.method === "DELETE") return Promise.resolve(new Response(null, { status: 204 }));
    if (url.endsWith("/s3") && init?.method === "PUT") return answer({ id: "s3", revision: 5 });
    return Promise.reject(new TypeError("unexpected"));
  });
  const { useCollages } = await import("./collages");
  const keys = () => useCollages.getState().collages.map((c) => c.key);
  const size = () => ({ width: 800, height: 600 });

  const first = await useCollages.getState().takeOut("out-1", size);
  expect(first).toEqual({ done: 0, total: 2, problem: "offline" });
  // Already out of the collage here, and waiting to tell the server
  const three = useCollages.getState().collages.find((c) => c.key === "three")!;
  expect(three.picture!.layers.map((l) => l.photo.imageId)).toEqual(["b", "c"]);
  expect(three.purge).toEqual(["out-1"]);
  expect(keys()).toContain("two");

  online = true;
  const again = await useCollages.getState().takeOut("out-1", size);
  expect(again).toEqual({ done: 2, total: 2, problem: undefined });
  expect(keys()).toEqual(["three", "other"]);
  const put = server.mock.calls.find((c) => String(c[0]).endsWith("/s3") && c[1]?.method === "PUT")!;
  const body = JSON.parse(String(put[1].body));
  expect(body.purge).toEqual(["out-1"]);
  expect(JSON.stringify(body.state)).not.toContain("out-1");
  expect(useCollages.getState().collages.find((c) => c.key === "three")!.purge).toBeUndefined();
  // Nothing else touched
  expect(server.mock.calls.some((c) => String(c[0]).endsWith("/s9"))).toBe(false);
});

it("after an edit conflict, keeps the covers the server added to its layers (serials it found itself)", async () => {
  vi.useFakeTimers();
  const { newEditState, edit } = await import("../editor/editState");
  const serial = { x: 0.3, y: 0.4, width: 0.2, height: 0.05, color: "#14161a" as const };
  const layer = (e = newEditState(2)) => ({ id: "l0", photo: { imageId: "sync-p", batchId: null }, kind: "photo", frame: { x: 0, y: 0, width: 1, height: 1 }, edit: e });
  const mineNow = { version: 1, kind: "layout", layers: [layer(edit(newEditState(2), { adjust: { brightness: 0.2, contrast: 0 } }))] } as unknown as PictureState;
  const theirs = { version: 1, kind: "layout", layers: [layer(edit(newEditState(2), { covers: [serial] }))] };
  store["studio.collages"] = JSON.stringify([{ key: "k", picture: { ...mineNow, layers: [layer()] }, serverId: "s5", revision: 1, updatedAt: 1 }]);
  const puts: { base_revision: number; state: PictureState }[] = [];
  server.mockImplementation((url: string, init?: RequestInit) => {
    if (!url.endsWith("/s5")) return Promise.reject(new TypeError("offline"));
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      puts.push(body);
      return body.base_revision === 2 ? answer({ id: "s5", revision: 3 }) : answer({ error: { code: "edit_conflict", message: "Changed elsewhere." } }, 409);
    }
    return answer({ id: "s5", revision: 2, state: theirs });
  });
  const { useCollages, SYNC_MS } = await import("./collages");
  useCollages.getState().update("k", mineNow);
  await vi.advanceTimersByTimeAsync(SYNC_MS + 10);
  expect(puts.map((p) => p.base_revision)).toEqual([1, 2]);
  const sent = puts[1].state.layers[0].edit;
  expect(sent.covers).toEqual([serial]);
  expect(sent.adjust.brightness).toBe(0.2); // what the seller did here still wins
  const c = useCollages.getState().collages.find((x) => x.key === "k")!;
  expect(c.picture!.layers[0].edit.covers).toEqual([serial]);
  expect(c).toMatchObject({ revision: 3, unsent: false });
  await vi.advanceTimersByTimeAsync(SYNC_MS * 5);
  expect(puts).toHaveLength(2);
  vi.useRealTimers();
});
