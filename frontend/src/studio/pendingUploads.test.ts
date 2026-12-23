import { afterEach, beforeEach, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ putFile: vi.fn(), getFile: vi.fn(), dropFile: vi.fn() }));
vi.mock("./keptFiles", () => files);

const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const entry = (key: string, name: string, addedAt = 1000) => ({ key, name, addedAt, file: file(name) });
let kept: Map<string, File>;
let held: string[];
/** A fresh page, as after a reload. */
async function page() {
  vi.resetModules();
  return import("./pendingUploads");
}
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  kept = new Map();
  held = [];
  vi.stubGlobal("navigator", { locks: { request: (name: string) => { held.push(name); return new Promise(() => {}); }, query: async () => ({ held: held.map((name) => ({ name })) }) } });
  files.putFile.mockReset().mockImplementation(async (k: string, f: File) => void kept.set(k, f));
  files.getFile.mockReset().mockImplementation(async (k: string) => kept.get(k));
  files.dropFile.mockReset().mockImplementation(async (k: string) => void kept.delete(k));
});
afterEach(() => vi.unstubAllGlobals());

it("lists what wasn't uploaded after a reload, with its file", async () => {
  const before = await page();
  await before.keepPending([entry("a", "a.jpg"), entry("b", "b.jpg")]);
  before.donePending("a");
  held = []; // that page is gone
  const left = await (await page()).unfinished();
  expect(left.map((p) => [p.key, p.name, p.file?.name])).toEqual([["b", "b.jpg", "b.jpg"]]);
  expect([...kept.keys()]).toEqual(["b"]);
});

it("still names a photo whose file the browser didn't keep", async () => {
  files.putFile.mockRejectedValue(new DOMException("full", "QuotaExceededError"));
  await (await page()).keepPending([entry("a", "a.jpg")]);
  held = [];
  expect(await (await page()).unfinished()).toMatchObject([{ key: "a", name: "a.jpg", file: undefined }]);
});

it("doesn't keep the file of a photo uploaded before it was written", async () => {
  const p = await page();
  const keeping = p.keepPending([entry("a", "a.jpg"), entry("b", "b.jpg")]);
  p.donePending("b");
  await keeping;
  expect([...kept.keys()]).toEqual(["a"]);
});

it("leaves alone what another open tab is still uploading", async () => {
  vi.useFakeTimers();
  try {
    await (await page()).keepPending([entry("a", "a.jpg")]);
    const left = (await page()).unfinished();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await left).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("finds an upload that arrived although its answer was lost", async () => {
  const { findArrived } = await page();
  const at = (ms: number) => new Date(ms).toISOString();
  const list = [
    { image_id: "old", filename: "image.jpg", created_at: at(100_000) },
    { image_id: "mine", filename: "image.jpg", created_at: at(900_000) },
    { image_id: "new", filename: "image.jpg", created_at: at(901_000) },
    { image_id: "other", filename: "b.jpg", created_at: at(901_000) },
  ];
  expect(findArrived(list, "image.jpg", 900_000, new Set(["mine"]))?.image_id).toBe("new");
  expect(findArrived(list, "image.jpg", 900_000, new Set(["mine", "new"]))).toBeUndefined();
  // Without a time it can't be told apart from an older photo: better twice than lost
  expect(findArrived([{ image_id: "x", filename: "image.jpg" }], "image.jpg", 900_000, new Set())).toBeUndefined();
});
