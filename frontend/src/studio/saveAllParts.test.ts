import { describe, expect, it, vi } from "vitest";

vi.mock("../listing/listings", () => ({ getListing: vi.fn(async () => undefined), useListings: { getState: () => ({ entries: {} }) } }));
vi.mock("./SaveSheet", () => ({ makeFile: vi.fn(async (_s: unknown, _id: string, name: string) => ({ file: new File(["x"], name), url: "" })) }));
vi.mock("./server", () => ({ getEdit: vi.fn(async () => undefined) }));
vi.mock("./richerAuto", () => ({ withAutoRicher: (_key: string, state: unknown) => state }));
vi.mock("./edits", async () => {
  const { newEditState } = await import("../editor/editState");
  return { loadLocalEdit: () => undefined, startState: () => ({ ...newEditState(), background: { kind: "color", color: "#ffffff" } }) };
});
const { prepareSaveAll, partsOf, partZipName, groupItems } = await import("./saveAllRun");
const { partsLine } = await import("./saveAll");
type Part = Awaited<Parameters<NonNullable<Parameters<typeof prepareSaveAll>[1]["parts"]>["onPart"]>[0]>;

const clear = { read: async () => ({ status: "done" as const, cover: [] }), ask: async () => ({ status: "done" as const, cover: [] }), applied: () => new Set<string>(), wait: async () => undefined, now: () => 0 };
const photo = (i: number, status = "ready") => ({ key: `k${i}`, name: `p${i}.jpg`, imageId: `img${i}`, status, width: 100, height: 80 }) as never;

async function run(count: number, size: number, onPart: (p: Part) => Promise<void> = async () => undefined, extra: { processing?: number[]; signal?: AbortSignal } = {}) {
  const photos = Array.from({ length: count }, (_, i) => photo(i + 1, extra.processing?.includes(i + 1) ? "removing" : "ready"));
  const parts: Part[] = [];
  const result = await prepareSaveAll(photos, {
    target: "ebay", withText: false, onProgress: () => undefined, signal: extra.signal ?? new AbortController().signal, covers: clear,
    parts: { size, onPart: async (p) => (parts.push(p), onPart(p)) },
  });
  return { result, parts, photos };
}

describe("a big Save all, in parts", () => {
  it("hands over parts of the size asked for, numbered, and every photo once", async () => {
    const { result, parts } = await run(7, 3);
    expect(parts.map((p) => [p.index, p.total, p.files.length])).toEqual([[1, 3, 3], [2, 3, 3], [3, 3, 1]]);
    expect(parts.flatMap((p) => p.items.map((i) => i.folder))).toEqual(["01-p1", "02-p2", "03-p3", "04-p4", "05-p5", "06-p6", "07-p7"]);
    expect(result.files).toHaveLength(7);
  });
  it("names and folders are those of a Save all in one go", async () => {
    const { result, photos } = await run(5, 2);
    const once = await prepareSaveAll(photos, { target: "ebay", withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers: clear });
    expect(result.items.map((i) => [i.folder, i.files.map((f) => f.name)])).toEqual(once.items.map((i) => [i.folder, i.files.map((f) => f.name)]));
  });
  it("an item's photos share one folder, numbered on", () => {
    const made = (n: number) => ({ key: `k${n}`, file: new File(["x"], "a.jpg"), group: "item:dell", item: "dell", stem: "dell", label: "Dell", look: "ebay", format: "jpg" as const });
    const whole = groupItems([made(1), made(2), made(3)], "ebay", false);
    expect(whole.items).toHaveLength(1);
    expect(whole.files.map((f) => f.name)).toEqual(["01-dell-ebay.jpg", "02-dell-ebay.jpg", "03-dell-ebay.jpg"]);
  });
  it("photos still processing aren't counted in the parts", async () => {
    const { parts, result } = await run(5, 2, undefined, { processing: [2, 4] });
    expect(parts.map((p) => p.files.length)).toEqual([2, 1]);
    expect(result.leftOut).toBe(2);
    expect(partsOf([photo(1), photo(2, "removing"), photo(3)], 2)).toBe(1);
  });
  it("few photos: no parts, as before", async () => {
    const { parts, result } = await run(3, 3);
    expect(parts).toEqual([]);
    expect(result.files).toHaveLength(3);
  });
  it("the next part waits for the one before, while it is made meanwhile", async () => {
    let release!: () => void;
    const first = new Promise<void>((r) => (release = r));
    const seen: number[] = [];
    const done = run(6, 2, async (p) => {
      seen.push(p.index);
      if (p.index === 1) await first;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual([1]);
    release();
    await done;
    expect(seen).toEqual([1, 2, 3]);
  });
  it("cancelled while a part waits: stops, and nothing more is handed over", async () => {
    const stop = new AbortController();
    const seen: number[] = [];
    const done = run(6, 2, async (p) => {
      seen.push(p.index);
      stop.abort();
      throw new DOMException("Cancelled", "AbortError");
    }, { signal: stop.signal });
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
    expect(seen).toEqual([1]);
  });
  it("says where it is", () => {
    expect(partZipName({ index: 2, total: 6 }, new Date(2026, 11, 22))).toBe("photo-studio-2026-12-22-part-2-of-6.zip");
    expect(partsLine({ total: 6, saved: 0, done: 12, of: 300 })).toBe("Making part 1 of 6\u2026 12 of 300 photos");
    expect(partsLine({ total: 6, saved: 1, done: 63, of: 300 })).toBe("Part 1 of 6 saved. Making part 2 of 6\u2026 63 of 300 photos");
    expect(partsLine({ total: 6, saved: 1, done: 100, of: 300, ready: { part: { index: 2 } } })).toBe("Part 1 of 6 saved. Part 2 of 6 is ready.");
  });
});
