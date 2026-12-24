import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

it("keeps a new id for the upload, also when the file is offered again after a reload", async () => {
  const first = await page();
  await first.keepPending([entry("1-1", "mug.jpg")]);
  expect(first.idFor("1-1")).toBe("1-1");
  const id = first.newIdFor("1-1");
  expect(first.idFor("1-1")).toBe(id);
  const next = await page();
  await next.keepPending([entry("1-1", "mug.jpg")]);
  expect(next.idFor("1-1")).toBe(id);
});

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

describe("a batch larger than the browser should hold", () => {
  const MB = 1_000_000;
  const big = (key: string, size: number) => {
    const e = entry(key, `${key}.jpg`);
    Object.defineProperty(e.file, "size", { value: size * MB });
    return e;
  };
  const settle = () => new Promise((r) => setTimeout(r));
  it("keeps the files that upload next, up to the limit, and names the rest", async () => {
    await (await page()).keepPending([big("a", 120), big("b", 120), big("c", 120), big("d", 10)]);
    expect([...kept.keys()]).toEqual(["a", "b"]);
    held = [];
    const left = await (await page()).unfinished();
    expect(left.map((p) => [p.name, !!p.file])).toEqual([["a.jpg", true], ["b.jpg", true], ["c.jpg", false], ["d.jpg", false]]);
  });
  it("goes on keeping as uploads finish, so a reload midway still has the next ones", async () => {
    const p = await page();
    await p.keepPending([big("a", 120), big("b", 120), big("c", 120), big("d", 120)]);
    p.donePending("a");
    await settle();
    expect([...kept.keys()]).toEqual(["b", "c"]);
    p.donePending("b", "c");
    await settle();
    expect([...kept.keys()]).toEqual(["d"]);
  });
  it("counts what an earlier page left here", async () => {
    await (await page()).keepPending([big("a", 200)]);
    held = [];
    const next = await page();
    await next.unfinished();
    await next.keepPending([big("b", 200)]);
    expect([...kept.keys()]).toEqual(["a"]);
    next.donePending("a");
    await settle();
    expect([...kept.keys()]).toEqual(["b"]);
  });
  it("passes over a file that is too large by itself, or that the browser refuses", async () => {
    files.putFile.mockImplementation(async (k: string, f: File) => {
      if (k === "b") throw new DOMException("full", "QuotaExceededError");
      kept.set(k, f);
    });
    await (await page()).keepPending([big("a", 400), big("b", 250), big("c", 250)]);
    expect([...kept.keys()]).toEqual(["c"]);
  });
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

it("finds an upload that arrived although its answer was lost, by its id and never its name", async () => {
  const { findArrived } = await page();
  const list = [
    { image_id: "another", client_id: "2-2" },
    { image_id: "mine", client_id: "1-1" },
    { image_id: "older" },
  ];
  expect(findArrived(list, "1-1")?.image_id).toBe("mine");
  expect(findArrived(list, "3-3")).toBeUndefined();
});
