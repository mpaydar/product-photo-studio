import { expect, it } from "vitest";
import { exifTakenAt } from "../items/exifTime";
import { exifTimeSegment, withTakenAt } from "./exifWrite";

// The smallest JPEG shape the writer looks at: SOI, a JFIF APP0, then the picture (SOS) and EOI
const jfif = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
const jpeg = (head: number[] = jfif) => new Blob([new Uint8Array([0xff, 0xd8, ...head, 0xff, 0xda, 0x00, 0x02, 0x00, 0xff, 0xd9])], { type: "image/jpeg" });
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

// The same bytes are checked in backend/tests/test_metadata.py (test_camera_exif_time_is_read): keep both in step
export const SEGMENT_2026_12_25_0840_PLUS0100 =
  "ffe1005b4578696600004d4d002a0000000800018769000400000001000000" + "1a00000000000290030002000000140000003890110002000000070000004c00000000"
  + "323032363a31323a32352030383a34303a313200" + "2b30313a303000";

it("writes DateTimeOriginal and OffsetTimeOriginal, in the bytes the backend test reads", () => {
  // A fixed local time and zone: 2026-12-25 08:40:12, UTC+01:00
  const at = { getFullYear: () => 2026, getMonth: () => 11, getDate: () => 25, getHours: () => 8, getMinutes: () => 40, getSeconds: () => 12, getTimezoneOffset: () => -60 } as Date;
  expect(hex(exifTimeSegment(at))).toBe(SEGMENT_2026_12_25_0840_PLUS0100);
  const west = { ...at, getTimezoneOffset: () => 330 } as unknown as Date;
  expect(hex(exifTimeSegment(west)).endsWith(hex(new TextEncoder().encode("-05:30\0")))).toBe(true);
});

it("the app's own reader finds the time it wrote (after JFIF, or right after SOI)", async () => {
  const at = new Date(2026, 11, 25, 8, 40, 12);
  const out = await withTakenAt(jpeg(), at);
  expect(await exifTakenAt(out)).toBe(Date.UTC(2026, 11, 25, 8, 40, 12));
  const bytes = new Uint8Array(await out.arrayBuffer());
  expect(hex(bytes.subarray(0, 2 + jfif.length + 4))).toBe("ffd8" + hex(new Uint8Array(jfif)) + "ffe1005b");
  const bare = await withTakenAt(jpeg([]), at);
  expect(hex(new Uint8Array(await bare.arrayBuffer()).subarray(0, 4))).toBe("ffd8ffe1");
  expect(await exifTakenAt(bare)).toBe(Date.UTC(2026, 11, 25, 8, 40, 12));
});

it("leaves alone a photo that has EXIF already, or isn't a JPEG", async () => {
  const at = new Date(2026, 11, 25, 8, 40, 12);
  const once = await withTakenAt(jpeg(), at);
  const twice = await withTakenAt(once, new Date(2027, 0, 1));
  expect(twice).toBe(once);
  const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
  expect(await withTakenAt(png, at)).toBe(png);
  const junk = new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });
  expect(await withTakenAt(junk, at)).toBe(junk);
});
