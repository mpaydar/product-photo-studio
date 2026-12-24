import { afterEach, beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ features: { items: true } }) }));
});
afterEach(() => vi.restoreAllMocks());

const load = async () => {
  vi.resetModules();
  return import("./grouper");
};
const file = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "image/jpeg", lastModified: 0 });
let now = Date.UTC(2026, 11, 23, 21);
const shoot = (g: Awaited<ReturnType<typeof load>>, key: string, after = 4000) => {
  now += after;
  vi.spyOn(Date, "now").mockReturnValue(now);
  g.planGroups([{ key, name: `${key}.jpg`, file: file(`${key}.jpg`) }], "camera");
};
const items = (imageId: string) => async () => [{ id: "item-A", title: "Dell Latitude", photo_ids: [imageId] }] as never;

it("5 camera shots in 20 s: the first makes the item, the other 4 join it, with the line", async () => {
  const g = await load();
  for (const k of ["a", "b", "c", "d", "e"]) shoot(g, k);
  const arrival = async (key: string) => (key === "a" ? "img-a" : "gone");
  expect(await g.itemIdFor("a", arrival, items("img-a"))).toBeUndefined();
  for (const k of ["b", "c", "d", "e"]) expect(await g.itemIdFor(k, arrival, items("img-a"))).toBe("item-A");
  expect(g.useGrouping.getState().line).toEqual({ key: "e", name: "Dell Latitude", count: 5 });
});

it("a 3-minute gap starts a new item", async () => {
  const g = await load();
  shoot(g, "a");
  shoot(g, "b", 3 * 60_000);
  expect(await g.itemIdFor("b", async () => "img-a", items("img-a"))).toBeUndefined();
  expect(g.useGrouping.getState().line).toBeUndefined();
});

it("the first photo failed: the next one starts the item and the rest join it, none lost", async () => {
  const g = await load();
  for (const k of ["a", "b", "c"]) shoot(g, k);
  const arrival = async (key: string) => (key === "a" ? "gone" : "img-b");
  expect(await g.itemIdFor("b", arrival, items("img-b"))).toBeUndefined();
  expect(await g.itemIdFor("c", arrival, items("img-b"))).toBe("item-A");
});

it("the setting off: every photo its own item; an open item screen still decides", async () => {
  const g = await load();
  g.setGroupingOn(false);
  expect(store.get("studio.groupShots")).toBe("off");
  shoot(g, "a");
  shoot(g, "b");
  expect(await g.itemIdFor("b", async () => "img-a", items("img-a"))).toBeUndefined();
  g.chooseItem("chosen-1");
  shoot(g, "c");
  expect(await g.itemIdFor("c", async () => "img-a", items("img-a"))).toBe("chosen-1");
});

it("Undo and New item while still sending: on its own, and New item is what the next shots join", async () => {
  const g = await load();
  for (const k of ["a", "b"]) shoot(g, k);
  expect(await g.undoJoin("b", false)).toBe(true);
  expect(await g.itemIdFor("b", async () => "img-a", items("img-a"))).toBeUndefined();
  shoot(g, "c");
  expect(g.newItemFrom("c")).toBe(true);
  shoot(g, "d");
  expect(await g.itemIdFor("d", async (k) => (k === "c" ? "img-c" : "gone"), items("img-c"))).toBe("item-A");
  // On the server already: the move waits for item moves
  expect(await g.undoJoin("d", true)).toBe(false);
});

it("a gallery photo without EXIF never joins an earlier item by its file time", async () => {
  const g = await load();
  shoot(g, "a");
  g.planGroups([{ key: "p", name: "p.jpg", file: new File([new Uint8Array([1])], "p.jpg", { lastModified: now + 1000 }) }], "pick");
  expect(await g.itemIdFor("p", async () => "img-a", items("img-a"))).toBeUndefined();
});

it("Items off on the server: nothing is planned", async () => {
  vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ features: {} }) }));
  const g = await load();
  shoot(g, "a");
  shoot(g, "b");
  expect(await g.itemIdFor("b", async () => "img-a", items("img-a"))).toBeUndefined();
});

it("Undo after upload waits while the photo is busy (its cutout), then moves it to its own item", async () => {
  vi.resetModules();
  const { ApiError } = await import("../lib/http");
  let tries = 0;
  vi.doMock("./api", () => ({
    moveToItem: vi.fn(),
    newItemOf: vi.fn(async () => {
      if (tries++ < 2) throw new ApiError("busy", 409, { code: "busy" });
      return { item: { id: "new-1" }, from: [] };
    }),
  }));
  vi.useFakeTimers();
  vi.stubGlobal("window", { dispatchEvent: () => true });
  const g = await import("./grouper");
  const done = g.splitOff("k", "img-k", true);
  expect(g.useGrouping.getState().moving).toBe("Moving…");
  await vi.advanceTimersByTimeAsync(5000);
  await done;
  expect(tries).toBe(3);
  expect(g.useGrouping.getState().moving).toBe("New item started.");
  vi.useRealTimers();
  vi.doUnmock("./api");
});

it("Combine with previous item: the one made just before", async () => {
  const { previousItem } = await import("./groupShots");
  const at = (id: string, created_at: string) => ({ id, created_at });
  const items = [at("a", "2026-12-23T20:00"), at("b", "2026-12-23T21:00"), at("c", "2026-12-23T22:00")];
  expect(previousItem(items, items[2])?.id).toBe("b");
  expect(previousItem(items, items[0])).toBeUndefined();
  expect(previousItem(undefined, items[0])).toBeUndefined();
});

it("New item on a sent photo: a shot taken while it still moves joins the new item, not the old one", async () => {
  vi.resetModules();
  let finish: (v: unknown) => void = () => undefined;
  vi.doMock("./api", () => ({ moveToItem: vi.fn(), newItemOf: vi.fn(() => new Promise((r) => (finish = r))) }));
  vi.stubGlobal("window", { dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
  const g = await import("./grouper");
  shoot(g, "a");
  shoot(g, "b");
  const arrival = async (key: string) => (key === "a" ? "img-a" : "img-b");
  expect(await g.itemIdFor("b", arrival, items("img-a"))).toBe("item-A");
  // New item on b, already on the server: the move is slow
  const moving = g.splitOff("b", "img-b", true);
  expect(g.useGrouping.getState().moving).toBe("Moving…");
  shoot(g, "c");
  const target = g.itemIdFor("c", arrival, items("img-a"));
  // c is planned, and waits, while the move is still running
  await new Promise((r) => setTimeout(r, 20));
  expect(g.useGrouping.getState().line).toEqual({ key: "c", name: undefined, count: 2 });
  finish({ item: { id: "item-B" }, from: [{ item_id: "item-A", emptied: false }] });
  expect(await target).toBe("item-B");
  await moving;
  // c's line says it, not a late "New item started."
  expect(g.useGrouping.getState().moving).toBeUndefined();
  expect(g.useGrouping.getState().line?.count).toBe(2);
  // And the next one too, now without waiting
  shoot(g, "d");
  expect(await g.itemIdFor("d", arrival, items("img-a"))).toBe("item-B");
  expect(g.cameFrom("item-B")).toBe("item-A");
  vi.doUnmock("./api");
});

it("New item whose move fails: the shot that waited starts its own item", async () => {
  vi.resetModules();
  vi.doMock("./api", () => ({ moveToItem: vi.fn(), newItemOf: vi.fn(async () => { throw new Error("offline"); }) }));
  vi.stubGlobal("window", { dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
  const g = await import("./grouper");
  shoot(g, "a");
  shoot(g, "b");
  const arrival = async (key: string) => (key === "a" ? "img-a" : "img-b");
  await g.itemIdFor("b", arrival, items("img-a"));
  const moving = g.splitOff("b", "img-b", true);
  shoot(g, "c");
  expect(await g.itemIdFor("c", arrival, items("img-a"))).toBeUndefined();
  await moving;
  expect(g.useGrouping.getState().moving).toBe("Couldn't move the photo. Try again from its item.");
  vi.doUnmock("./api");
});

it("Not this item remembers where the photo came from, for Put back", async () => {
  vi.resetModules();
  const moveToItem = vi.fn(async () => ({ item: { id: "item-A" }, from: [] }));
  vi.doMock("./api", () => ({ moveToItem, newItemOf: vi.fn(async () => ({ item: { id: "item-N" }, from: [{ item_id: "item-A", emptied: false }] })) }));
  vi.stubGlobal("window", { dispatchEvent: () => true, addEventListener: () => undefined, removeEventListener: () => undefined });
  const g = await import("./grouper");
  await g.notThisItem("img-x");
  expect(g.cameFrom("item-N")).toBe("item-A");
  await g.putBack({ id: "item-A" } as never, { id: "item-N" } as never, ["img-x"]);
  expect(moveToItem).toHaveBeenCalledWith({ id: "item-A" }, ["img-x"]);
  expect(g.cameFrom("item-N")).toBeUndefined();
  vi.doUnmock("./api");
});
