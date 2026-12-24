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

it("photo 2 answered while uploading: only what the item lacks is used; a different category is kept back and said", async () => {
  const { useListings, entryFor, keptBackLine } = await import("./listings");
  const s = useListings.getState();
  // Photo 1 is in the item, which says Laptop by Dell
  s.inItem("a", "I1");
  s.answer("a", "img-a", { category: "laptop", brand: "Dell" });
  await vi.advanceTimersByTimeAsync(100);
  const before = patches().length;
  // Photo 2, still uploading (no item, no image id yet): the seller answers Phone and a model
  s.start("b");
  s.answer("b", undefined, { category: "phone", model: "T14" });
  // Its item is known now
  s.inItem("b", "I1");
  await vi.advanceTimersByTimeAsync(100);
  const item = entryFor(useListings.getState(), "a")!.listing;
  expect(item.category).toBe("laptop");
  expect(item.brand).toBe("Dell");
  expect(item.model).toBeNull();
  s.flush("b", "img-b");
  await vi.advanceTimersByTimeAsync(100);
  expect(patches().slice(before)).toEqual([]);
  // Another kind of thing: none of photo 2's answers are used, not even the model the item lacked
  expect(useListings.getState().keptBack).toMatchObject({ key: "b", otherKind: "laptop" });
  expect(keptBackLine(useListings.getState().keptBack!)).toBe("This item already says Laptop, so your answers on this photo weren't used.");
  // The same answer as the item's: nothing kept back, nothing said
  s.endKeptBack();
  s.answer("c", undefined, { brand: "Dell" });
  s.inItem("c", "I1");
  expect(useListings.getState().keptBack).toBeUndefined();
});

it("photo 2's early answers, with the item's listing not on this device yet: checked against the server's first", async () => {
  const { useListings, entryFor } = await import("./listings");
  const s = useListings.getState();
  // The item was answered on another device: Laptop
  fetch.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === "PATCH" ? new Response(JSON.stringify({ revision: 2, listing: {} })) : new Response(JSON.stringify({ revision: 1, category: "laptop" })));
  s.answer("b", undefined, { category: "phone", model: "T14" });
  s.inItem("b", "I1");
  await s.flush("b", "img-b");
  await vi.advanceTimersByTimeAsync(100);
  expect(entryFor(useListings.getState(), "b")!.listing.category).toBe("laptop");
  expect(patches()).toEqual([]);
  expect(useListings.getState().keptBack).toMatchObject({ key: "b", otherKind: "laptop" });
});

it("offline when its item becomes known: photo 2's early answers wait, never sent unchecked", async () => {
  const { useListings } = await import("./listings");
  const s = useListings.getState();
  fetch.mockImplementation(async () => { throw new TypeError("offline"); });
  s.answer("b", undefined, { category: "phone" });
  s.inItem("b", "I1");
  await s.flush("b", "img-b");
  await vi.advanceTimersByTimeAsync(100);
  expect(patches()).toEqual([]);
  expect(useListings.getState().entries["item:I1"].unsent).toEqual({ category: "phone" });
});

it("Laptop vs Phone + Samsung: none of the photo's answers, and said so", async () => {
  const { fillMissing, keptBackLine } = await import("./listings");
  const { emptyListing } = await import("./listing");
  const item = { ...emptyListing(), revision: 1, category: "laptop" as const };
  const out = fillMissing(item, {}, { category: "phone", brand: "Samsung" });
  expect(out.fill).toEqual({});
  expect(out.otherKind).toBe("laptop");
  expect(keptBackLine(out)).toBe("This item already says Laptop, so your answers on this photo weren't used.");
});

it("same kind, other fields differ: what's missing is filled, each one not used is named in the app's words", async () => {
  const { fillMissing, keptBackLine } = await import("./listings");
  const { emptyListing } = await import("./listing");
  const item = { ...emptyListing(), revision: 1, category: "phone" as const, brand: "Apple", condition: "used_fair" as const };
  const one = fillMissing(item, {}, { category: "phone", condition: "used_good", model: "S24" });
  expect(one.fill).toEqual({ model: "S24" });
  expect(one.otherKind).toBeUndefined();
  expect(keptBackLine(one)).toBe("This item already has its own answers, so \u201cUsed, good\u201d from this photo wasn't used.");
  const two = fillMissing(item, {}, { condition: "used_good", brand: "Samsung" });
  expect(keptBackLine(two)).toBe("This item already has its own answers, so \u201cUsed, good\u201d and \u201cSamsung\u201d from this photo weren't used.");
  const tested = { ...item, tested: "yes" as const, model: "15" };
  const three = fillMissing(tested, {}, { condition: "used_good", brand: "Samsung", tested: "untested", model: "S24" });
  expect(keptBackLine(three)).toBe("This item already has its own answers, so some of your answers from this photo weren't used.");
});
