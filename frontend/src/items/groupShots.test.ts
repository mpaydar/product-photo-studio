import { describe, expect, it } from "vitest";
import { takenAtFrom } from "./exifTime";
import { addedLine, groupFor, JOIN_WITHIN_MS, MAX_PHOTOS, splitPick, type RecentItem, type ShotPhoto } from "./groupShots";

const t0 = Date.UTC(2026, 11, 23, 21, 0, 0);
const shot = (i: number, at: number, o: Partial<ShotPhoto> = {}): ShotPhoto => ({ key: `k${i}`, name: `IMG_${i}.jpg`, takenAt: at, source: "camera", ...o });
const recent = (o: Partial<RecentItem> = {}): RecentItem => ({ id: "item1", photoCount: 1, lastTakenAt: t0, lastSource: "camera", ...o });
const on = { enabled: true };

describe("groupFor: one photo", () => {
  it("5 shots within 20 s are 1 item", () => {
    let item = recent();
    for (let i = 1; i < 5; i++) {
      const at = t0 + i * 5000;
      expect(groupFor(shot(i, at), { ...on, recent: item })).toEqual({ kind: "join", itemId: "item1" });
      item = { ...item, photoCount: item.photoCount + 1, lastTakenAt: at };
    }
    expect(item.photoCount).toBe(5);
  });
  it("a 3-minute gap starts a new item; just inside 90 s joins", () => {
    expect(groupFor(shot(1, t0 + 3 * 60_000), { ...on, recent: recent() })).toEqual({ kind: "new" });
    expect(groupFor(shot(1, t0 + JOIN_WITHIN_MS), { ...on, recent: recent() }).kind).toBe("join");
  });
  it("two sure kinds that differ start a new item; unsure joins", () => {
    expect(groupFor(shot(1, t0 + 5000, { kind: "shoes" }), { ...on, recent: recent({ kind: "laptop" }) })).toEqual({ kind: "new" });
    expect(groupFor(shot(1, t0 + 5000), { ...on, recent: recent({ kind: "laptop" }) }).kind).toBe("join");
    expect(groupFor(shot(1, t0 + 5000, { kind: "laptop" }), { ...on, recent: recent({ kind: "laptop" }) }).kind).toBe("join");
  });
  it("12 photos is full; a closed item, or the setting off, takes none", () => {
    expect(groupFor(shot(1, t0 + 5000), { ...on, recent: recent({ photoCount: MAX_PHOTOS }) })).toEqual({ kind: "new" });
    expect(groupFor(shot(1, t0 + 5000), { ...on, recent: recent({ photoCount: MAX_PHOTOS - 1 }) }).kind).toBe("join");
    expect(groupFor(shot(1, t0 + 5000), { ...on, recent: recent({ closed: true }) })).toEqual({ kind: "new" });
    expect(groupFor(shot(1, t0 + 5000), { enabled: false, recent: recent() })).toEqual({ kind: "new" });
  });
  it("only a camera shot or an EXIF time joins by time: no time, or a file's time, never does", () => {
    expect(groupFor(shot(1, t0 + 5000, { source: "exif" }), { ...on, recent: recent({ lastSource: "exif" }) }).kind).toBe("join");
    expect(groupFor(shot(1, t0 + 5000, { source: "file" }), { ...on, recent: recent() })).toEqual({ kind: "new" });
    expect(groupFor({ key: "k", name: "a.jpg", source: "none" }, { ...on, recent: recent() })).toEqual({ kind: "new" });
    expect(groupFor(shot(1, t0 + 5000), { ...on, recent: recent({ lastSource: "file" }) })).toEqual({ kind: "new" });
  });
  it("an item the seller chose always decides", () => {
    expect(groupFor(shot(1, t0 + 3 * 60_000), { ...on, chosen: "mine", recent: recent() })).toEqual({ kind: "chosen", itemId: "mine" });
    expect(groupFor(shot(1, t0), { enabled: false, chosen: "mine" })).toEqual({ kind: "chosen", itemId: "mine" });
  });
});

describe("splitPick: several photos at once", () => {
  it("timed: split at gaps over 90 s, and at 12", () => {
    const pick = [0, 10, 20, 300, 310].map((s, i) => shot(i, t0 + s * 1000));
    expect(splitPick(pick).map((g) => g.map((p) => p.key))).toEqual([["k0", "k1", "k2"], ["k3", "k4"]]);
    const many = Array.from({ length: 14 }, (_, i) => shot(i, t0 + i * 1000));
    expect(splitPick(many).map((g) => g.length)).toEqual([12, 2]);
  });
  it("a sure kind that changes splits", () => {
    const pick = [shot(0, t0, { kind: "laptop" }), shot(1, t0 + 1000), shot(2, t0 + 2000, { kind: "shoes" })];
    expect(splitPick(pick).map((g) => g.map((p) => p.key))).toEqual([["k0", "k1"], ["k2"]]);
  });
  it("without camera or EXIF times: today's grouping, never by the file's time", () => {
    const pick = [0, 300].map((s, i) => shot(i, t0 + s * 1000, { source: "file", name: `IMG_${i}.jpg` }));
    expect(splitPick(pick)).toHaveLength(1);
  });
});

describe("EXIF DateTimeOriginal", () => {
  /** A JPEG start with an EXIF block: IFD0 → ExifIFD → 0x9003. */
  function jpeg(time: string, little = false): DataView {
    const tiff: number[] = [];
    const u16 = (n: number) => (little ? [n & 255, n >> 8] : [n >> 8, n & 255]);
    const u32 = (n: number) => (little ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
    tiff.push(...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8));
    // IFD0 at 8: one entry, the Exif pointer to 26
    tiff.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0));
    // ExifIFD at 26: one entry, DateTimeOriginal (ASCII, 20) at 44
    tiff.push(...u16(1), ...u16(0x9003), ...u16(2), ...u32(20), ...u32(44), ...u32(0));
    tiff.push(...[...time].map((c) => c.charCodeAt(0)), 0);
    const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const bytes = [0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xda, 0, 2];
    return new DataView(new Uint8Array(bytes).buffer);
  }
  it("reads it, either byte order; none without EXIF", () => {
    expect(takenAtFrom(jpeg("2026:12:23 21:00:05"))).toBe(t0 + 5000);
    expect(takenAtFrom(jpeg("2026:12:23 21:00:05", true))).toBe(t0 + 5000);
    expect(takenAtFrom(new DataView(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer))).toBeUndefined();
    expect(takenAtFrom(new DataView(new Uint8Array([0x89, 0x50]).buffer))).toBeUndefined();
    expect(takenAtFrom(jpeg("0000:00:00 00:00:00"))).toBeUndefined();
  });
});

it("the line", () => {
  expect(addedLine("Dell Latitude", 3)).toBe("Added to Dell Latitude \u00b7 3 photos");
  expect(addedLine("", 2)).toBe("Added to this item \u00b7 2 photos");
});
