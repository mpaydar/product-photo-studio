import { describe, expect, it, vi } from "vitest";
import { newEditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import type { TextRead } from "./textRead";

const made: { state: { covers?: unknown[] } }[] = [];
vi.mock("../listing/listings", () => ({ getListing: vi.fn(async () => undefined), useListings: { getState: () => ({ entries: {} }) } }));
vi.mock("./SaveSheet", () => ({
  makeFile: vi.fn(async (state: { covers?: unknown[] }, _id: string, name: string) => (made.push({ state }), { file: new File(["x"], name), url: "blob:x" })),
}));
vi.mock("./server", () => ({ getEdit: vi.fn(async () => ({ revision: 0, state: null })) }));
vi.mock("./richerAuto", () => ({ withAutoRicher: (_key: string, state: unknown) => state }));
vi.mock("./edits", async () => {
  const { newEditState } = await import("../editor/editState");
  return { localEdit: () => undefined, startState: () => ({ ...newEditState(), background: { kind: "color", color: "#ffffff" } }) };
});
const { withSerialCovers, checkingLine, uncheckedLine, coveredPart, saveCheckingLabel } = await import("./saveAllCovers");
const { prepareSaveAll, groupItems, leaveOut, placeLate } = await import("./saveAllRun");
globalThis.URL.revokeObjectURL = () => undefined;

const SERIAL = { id: "c1", kind: "serial" as const, conf: "high" as const, apply: true, box: [100, 200, 300, 240] as [number, number, number, number], line_height: 30 };
const OFFERED = { ...SERIAL, id: "c2", conf: "medium" as const, apply: false };
const PHOTO = { key: "k1", name: "laptop.jpg", imageId: "img1", status: "ready" as const, width: 1000, height: 800 };

/** A stand-in text check: the reads it gives in turn, a clock that moves with each wait. */
function deps(reads: (TextRead | Error)[], { applied = [] as string[], asked = [] as string[] } = {}) {
  let t = 0;
  const next = async () => {
    const r = reads.length > 1 ? reads.shift()! : reads[0];
    if (r instanceof Error) throw r;
    return r;
  };
  return {
    read: next,
    ask: async (id: string) => (asked.push(id), next()),
    applied: () => new Set(applied),
    wait: async (ms: number) => void (t += ms),
    now: () => t,
  };
}

describe("Save all covers serial numbers as the editor would", () => {
  const state = newEditState();
  it("a serial the server is sure of is covered, as a mosaic over its box", async () => {
    const check = await withSerialCovers(PHOTO, state, 60_000, deps([{ status: "done", cover: [SERIAL, OFFERED] }]));
    expect(check.kind).toBe("covered");
    if (check.kind !== "covered") return;
    expect(check.count).toBe(1);
    expect(check.state.covers).toHaveLength(1);
    expect(check.state.covers![0]).toMatchObject({ style: "mosaic" });
    expect(check.state.covers![0].x).toBeCloseTo(0.1, 1);
  });
  it("one the seller showed again in the editor stays shown", async () => {
    const check = await withSerialCovers(PHOTO, state, 60_000, deps([{ status: "done", cover: [SERIAL] }], { applied: ["c1"] }));
    expect(check.kind).toBe("clear");
  });
  it("never read yet: asks for a read now, then waits for it", async () => {
    const asked: string[] = [];
    const check = await withSerialCovers(PHOTO, state, 60_000, deps([{ status: "none" }, { status: "queued" }, { status: "running" }, { status: "done", cover: [SERIAL] }], { asked }));
    expect(asked).toEqual(["img1"]);
    expect(check.kind).toBe("covered");
  });
  it("still being read when the wait runs out: not saved (never silently uncovered)", async () => {
    expect((await withSerialCovers(PHOTO, state, 5_000, deps([{ status: "running" }]))).kind).toBe("reading");
  });
  it("a failed read, or a server that can't read text: saved, marked to check", async () => {
    expect((await withSerialCovers(PHOTO, state, 60_000, deps([{ status: "failed" }]))).kind).toBe("unchecked");
    expect((await withSerialCovers(PHOTO, state, 60_000, deps([{ status: "unavailable" }]))).kind).toBe("unchecked");
    expect((await withSerialCovers(PHOTO, state, 60_000, deps([new Error("offline")]))).kind).toBe("unchecked");
    expect((await withSerialCovers({ ...PHOTO, width: undefined }, state, 60_000, deps([{ status: "done", cover: [SERIAL] }]))).kind).toBe("unchecked");
  });
  it("a server without the text check (404) is as the editor takes it: nothing to cover", async () => {
    expect((await withSerialCovers(PHOTO, state, 60_000, deps([new ApiError("Not found", 404)]))).kind).toBe("clear");
  });
  it("Save all writes the file with the cover (it wrote 0 before), and leaves out one still being read", async () => {
    made.length = 0;
    const reads: Record<string, TextRead> = { img1: { status: "done", cover: [SERIAL] }, img2: { status: "running" } };
    let t = 0;
    const covers = { read: async (id: string) => reads[id], ask: async (id: string) => reads[id], applied: () => new Set<string>(), wait: async (ms: number) => void (t += ms), now: () => t };
    const result = await prepareSaveAll([PHOTO, { ...PHOTO, key: "k2", imageId: "img2", name: "back.jpg" }], { target: "ebay", withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers });
    expect(made).toHaveLength(1);
    expect(made[0].state.covers).toHaveLength(1);
    expect(result.checking).toEqual(["k2"]);
    expect(result.unchecked).toEqual([]);
    expect(result.covered).toBe(1);
    expect(checkingLine(result.checking.length)).toBe("1 photo is still being checked for serial numbers, so it wasn't saved.");
    expect(saveCheckingLabel(1)).toBe("Save it");
  });
  it("a photo still being checked keeps its number and place; Save them fills that gap, never a \"-2\"", async () => {
    const photo = (key: string, file?: boolean) => ({ key, file: file ? new File(["x"], key) : undefined, group: "item:dell", item: "dell", stem: "dell", label: "Dell", look: "facebook", format: "jpg" as const });
    // Facebook 7: the 3rd and the 9th are still being checked
    const made = Array.from({ length: 9 }, (_, i) => photo(`p${i + 1}`, i !== 2 && i !== 8));
    const first = groupItems(made, "facebook", false);
    expect(first.files.map((f) => f.name)).toEqual(["01-dell-facebook.jpg", "02-dell-facebook.jpg", "04-dell-facebook.jpg", "05-dell-facebook.jpg", "06-dell-facebook.jpg", "07-dell-facebook.jpg"]);
    expect(first.extra.map((f) => f.name)).toEqual(["08-dell-facebook.jpg"]);
    expect(first.late.get("p3")).toEqual({ folder: "01-dell", label: "Dell", name: "03-dell-facebook.jpg", extra: false });
    expect(first.late.get("p9")).toEqual({ folder: "01-dell", label: "Dell", name: "09-dell-facebook.jpg", extra: true });
    // Later, read: each goes where it would have gone, in the same item folder
    const later = placeLate([photo("p3", true), photo("p9", true)], first.late);
    expect(later.items).toHaveLength(1);
    expect(later.items[0].folder).toBe("01-dell");
    expect(later.files.map((f) => f.name)).toEqual(["03-dell-facebook.jpg"]);
    expect(later.extra.map((f) => f.name)).toEqual(["09-dell-facebook.jpg"]);
  });
  it("Save them, from the start: the late photo is written with its kept name", async () => {
    made.length = 0;
    let t = 0;
    const reads: Record<string, TextRead> = { img1: { status: "done", cover: [] }, img2: { status: "running" } };
    const covers = { read: async (id: string) => reads[id], ask: async (id: string) => reads[id], applied: () => new Set<string>(), wait: async (ms: number) => void (t += ms), now: () => t };
    const two = [PHOTO, { ...PHOTO, key: "k2", imageId: "img2", name: "back.jpg" }];
    const run = { target: "ebay" as const, withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers };
    const first = await prepareSaveAll(two, run);
    expect(first.files.map((f) => f.name)).toEqual(["01-laptop-ebay.jpg"]);
    const place = first.late.get("k2");
    expect(place).toBeDefined();
    reads.img2 = { status: "done", cover: [SERIAL] };
    const second = await prepareSaveAll([two[1]], { ...run, late: first.late });
    expect(second.files.map((f) => f.name)).toEqual([place!.name]);
    expect(second.items[0].folder).toBe(place!.folder);
    expect(second.covered).toBe(1);
    expect(second.checking).toEqual([]);
  });
  it("a failed read of the edit isn't no edit: the photo is left out, and Try again puts it in its place", async () => {
    const { getEdit } = await import("./server");
    const two = [PHOTO, { ...PHOTO, key: "k2", imageId: "img2", name: "back.jpg" }];
    const run = { target: "ebay" as const, withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers: deps([{ status: "done", cover: [] }]) };
    vi.mocked(getEdit).mockRejectedValueOnce(new ApiError("offline", 0));
    const first = await prepareSaveAll(two, run);
    expect(first.unread).toEqual(["k1"]);
    expect(first.files.map((f) => f.name)).toEqual(["01-back-ebay.jpg"]);
    expect(first.items[0].folder).toBe("02-back");
    const second = await prepareSaveAll([two[0]], { ...run, late: first.late });
    expect(second.unread).toEqual([]);
    expect(second.items[0].folder).toBe("01-laptop");
  });
  it("retaken on another device while its file is drawn: only that one is left out, with its place, and nothing is counted for it", async () => {
    const { makeFile } = await import("./SaveSheet");
    const two = [{ ...PHOTO, picture: 0 }, { ...PHOTO, key: "k2", imageId: "img2", name: "back.jpg", picture: 0 }];
    const run = { target: "ebay" as const, withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers: deps([{ status: "done", cover: [SERIAL] }]) };
    vi.mocked(makeFile).mockRejectedValueOnce(new ApiError("This photo was retaken. Load it again.", 409, { code: "picture_changed" }));
    const all = await prepareSaveAll(two, run);
    expect(all.both).toEqual(["k1"]);
    expect(all.files.map((f) => f.name)).toEqual(["01-back-ebay.jpg"]);
    expect(all.items[0].folder).toBe("02-back");
    expect(all.covered).toBe(1);
    expect([...all.drawn.keys()]).toEqual(["k2"]);
  });
  it("a photo changed after its file was made stays behind, with its place; the others are saved", async () => {
    const two = [PHOTO, { ...PHOTO, key: "k2", imageId: "img2", name: "back.jpg" }];
    const all = await prepareSaveAll(two, { target: "ebay", withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers: deps([{ status: "done", cover: [] }]) });
    const some = leaveOut(all, ["k1"]);
    expect(some.items.map((i) => i.folder)).toEqual(["02-back"]);
    expect(some.files).toHaveLength(1);
    expect(some.changed).toEqual(["k1"]);
    expect(some.late.get("k1")).toMatchObject({ folder: "01-laptop", name: "01-laptop-ebay.jpg" });
  });
  it("the lines, as UX worded them: one each per Save all, with a count", () => {
    expect(checkingLine(2)).toBe("2 photos are still being checked for serial numbers, so they weren't saved.");
    expect(saveCheckingLabel(2)).toBe("Save them");
    expect(uncheckedLine(1)).toBe("1 photo couldn't be checked for serial numbers. Look for any before you post.");
    expect(uncheckedLine(3)).toBe("3 photos couldn't be checked for serial numbers. Look for any before you post.");
    expect(coveredPart(2)).toBe("Serial numbers covered on 2");
    expect(coveredPart(0)).toBeUndefined();
  });
});

describe("Save all with more parts found than a photo can hide", () => {
  it("21 finds: the photo isn't saved, and the seller is told which", async () => {
    made.length = 0;
    const many = Array.from({ length: 21 }, (_, i) => ({ ...SERIAL, id: `c${i}`, box: [10 + (i % 5) * 150, 10 + Math.floor(i / 5) * 150, 100 + (i % 5) * 150, 40 + Math.floor(i / 5) * 150] as [number, number, number, number] }));
    const check = await withSerialCovers(PHOTO, newEditState(), 60_000, deps([{ status: "done", cover: many }]));
    expect(check.kind).toBe("tooMany");
    const covers = { read: async () => ({ status: "done", cover: many }) as TextRead, ask: async () => ({ status: "done", cover: many }) as TextRead, applied: () => new Set<string>(), wait: async () => undefined, now: () => 0 };
    const result = await prepareSaveAll([PHOTO], { target: "ebay", withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers });
    expect(made).toHaveLength(0);
    expect(result.tooMany).toEqual(["k1"]);
    const { tooManyLine } = await import("./saveAllCovers");
    expect(tooManyLine(1)).toBe("1 photo has too many parts to hide automatically, so it wasn't saved. Check it.");
  });
});

describe("21 finds by every path Save all uses (the tester's case)", () => {
  it("the editor tried first and couldn't hide them: nothing marked done, so Save all holds the photo too", async () => {
    const { hideFound, autoCovers } = await import("./textRead");
    const many = Array.from({ length: 21 }, (_, i) => ({ ...SERIAL, id: `c${i}`, box: [10 + (i % 5) * 150, 10 + Math.floor(i / 5) * 150, 100 + (i % 5) * 150, 40 + Math.floor(i / 5) * 150] as [number, number, number, number] }));
    const read = { status: "done", cover: many } as TextRead;
    // The editor, on opening: the same reader answer, this device's memory of what was hidden
    const applied = new Set<string>();
    const found = autoCovers(read, PHOTO, applied);
    expect(hideFound(newEditState(), found, (ids) => ids.forEach((id) => applied.add(id)))).toBeUndefined();
    expect(applied.size).toBe(0);
    // Save all: the server's read and this device's memory, as the editor left it
    made.length = 0;
    const covers = { read: async () => read, ask: async () => read, applied: () => applied, wait: async () => undefined, now: () => 0 };
    const result = await prepareSaveAll([PHOTO], { target: "ebay", withText: false, onProgress: () => undefined, signal: new AbortController().signal, covers });
    expect(made).toHaveLength(0);
    expect(result.tooMany).toEqual(["k1"]);
  });
  it("20 finds: hidden and marked done, as before", async () => {
    const { hideFound, autoCovers } = await import("./textRead");
    const twenty = Array.from({ length: 20 }, (_, i) => ({ ...SERIAL, id: `c${i}`, box: [10 + (i % 5) * 150, 10 + Math.floor(i / 5) * 150, 100 + (i % 5) * 150, 40 + Math.floor(i / 5) * 150] as [number, number, number, number] }));
    const applied = new Set<string>();
    const next = hideFound(newEditState(), autoCovers({ status: "done", cover: twenty } as TextRead, PHOTO, applied), (ids) => ids.forEach((id) => applied.add(id)));
    expect(next?.covers).toHaveLength(20);
    expect(applied.size).toBe(20);
  });
});
