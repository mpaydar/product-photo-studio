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
