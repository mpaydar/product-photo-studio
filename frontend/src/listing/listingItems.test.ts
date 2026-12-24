import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fetch = vi.fn();
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("navigator", { onLine: true });
  fetch.mockReset().mockImplementation(async () => new Response(JSON.stringify({ revision: 1, listing: {} })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const patches = () => fetch.mock.calls.filter((c) => (c[1] as RequestInit)?.method === "PATCH").map((c) => ({ url: String(c[0]), body: JSON.parse(String((c[1] as RequestInit).body)) }));

it("two photos of one item share its listing: an answer on one shows on the other, sent to the item", async () => {
  const { useListings, entryFor } = await import("./listings");
  const s = useListings.getState();
  s.inItem("a", "I1");
  s.inItem("b", "I1");
  s.answer("a", "img-a", { brand: "Dell" });
  await vi.advanceTimersByTimeAsync(100);
  expect(entryFor(useListings.getState(), "b")?.listing.brand).toBe("Dell");
  expect(patches()).toEqual([{ url: "/api/items/I1/listing", body: { brand: "Dell" } }]);
});

it("the second photo's cards don't ask again what the item has answered", async () => {
  const { useListings, entryFor } = await import("./listings");
  const s = useListings.getState();
  s.inItem("a", "I1");
  s.answer("a", "img-a", { brand: "Dell" });
  await vi.advanceTimersByTimeAsync(100);
  // Started before its item was known, as a photo just taken is
  s.start("b");
  expect(entryFor(useListings.getState(), "b")?.open).toBe(true);
  s.inItem("b", "I1");
  expect(entryFor(useListings.getState(), "b")?.open).toBe(false);
  expect(entryFor(useListings.getState(), "b")?.listing.brand).toBe("Dell");
});

it("moved to a new item: its answers stay the old item's, and unsent ones go to the old item, never the new", async () => {
  const { useListings, entryFor } = await import("./listings");
  const s = useListings.getState();
  s.inItem("a", "I1");
  fetch.mockImplementation(async () => new Response("{}", { status: 500 }));
  s.answer("a", "img-a", { brand: "Dell" });
  await vi.advanceTimersByTimeAsync(100);
  // Not this item: the photo is in I2 now; the server is back
  fetch.mockImplementation(async () => new Response(JSON.stringify({ revision: 1, listing: {} })));
  s.inItem("a", "I2");
  await vi.advanceTimersByTimeAsync(100);
  expect(entryFor(useListings.getState(), "a")).toBeUndefined();
  expect(patches().at(-1)).toEqual({ url: "/api/items/I1/listing", body: { brand: "Dell" } });
  expect(patches().some((p) => p.url.includes("I2"))).toBe(false);
  expect(useListings.getState().entries["item:I1"].unsent).toEqual({});
});

it("a photo's own entry from before its item was known becomes the item's", async () => {
  const { useListings, entryFor } = await import("./listings");
  const s = useListings.getState();
  s.answer("a", undefined, { model: "T14" });
  s.inItem("a", "I1");
  expect(useListings.getState().entries.a).toBeUndefined();
  expect(entryFor(useListings.getState(), "a")?.listing.model).toBe("T14");
  await vi.advanceTimersByTimeAsync(100);
  s.flush("a", "img-a");
  await vi.advanceTimersByTimeAsync(100);
  expect(patches()).toEqual([{ url: "/api/items/I1/listing", body: { model: "T14" } }]);
});

it("deleting one photo keeps its item's listing for the others", async () => {
  const { useListings, entryFor } = await import("./listings");
  const s = useListings.getState();
  s.inItem("a", "I1");
  s.inItem("b", "I1");
  s.answer("a", "img-a", { brand: "Dell" });
  s.forget("a");
  expect(entryFor(useListings.getState(), "b")?.listing.brand).toBe("Dell");
  expect(useListings.getState().items.a).toBeUndefined();
});
