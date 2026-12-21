import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../lib/http";
import { isSupported, UploadQueue, uploadKey } from "./uploadQueue";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const file = (name: string, size = 1) => ({ file: new File(["x".repeat(size)], name, { lastModified: 1 }) });
const files = (n: number) => Array.from({ length: n }, (_, i) => file(`p${i}.jpg`));
const states = (q: UploadQueue<string>) => q.getSnapshot().uploads.map((u) => u.state);
const settle = () => vi.advanceTimersByTimeAsync(60_000);

it("uploads 200 files with at most three at once", async () => {
  let now = 0;
  let most = 0;
  const q = new UploadQueue<string>({
    upload: async ({ file }) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 10));
      now--;
      return file.name;
    },
  });
  expect(q.add(files(200)).added).toBe(200);
  expect(q.active).toBe(true);
  await settle();
  expect(most).toBe(3);
  expect(new Set(states(q))).toEqual(new Set(["uploaded"]));
  expect(q.getSnapshot().uploads[7].result).toBe("p7.jpg");
  expect(q.active).toBe(false);
});

it("skips repeated and unsupported files, including those already in the batch", () => {
  const known = file("old.jpg");
  const q = new UploadQueue<string>({ upload: () => new Promise(() => {}), existingKeys: [uploadKey(known.file, "old.jpg")] });
  const result = q.add([known, file("a.jpg"), file("a.jpg"), file("a.jpg", 2), file("notes.pdf"), file("B.JPEG")]);
  expect(result.added).toBe(3);
  expect(result.duplicates).toHaveLength(2);
  expect(result.unsupported.map((f) => f.name)).toEqual(["notes.pdf"]);
});

it("trusts the file type over the name", () => {
  const typed = (name: string, type: string) => isSupported(new File([], name, { type }));
  expect(typed("IMG_1.HEIC", "image/jpeg")).toBe(true);
  expect(typed("IMG_1.HEIC", "image/heic")).toBe(false);
  expect(typed("photo.jpg", "")).toBe(true);
});

it("tries again after a dropped connection", async () => {
  const upload = vi.fn().mockRejectedValueOnce(new ApiError("offline", 0)).mockResolvedValue("ok");
  const q = new UploadQueue<string>({ upload });
  q.add(files(1));
  await vi.advanceTimersByTimeAsync(0);
  expect(states(q)).toEqual(["waiting"]);
  expect(q.active).toBe(true);
  await settle();
  expect(states(q)).toEqual(["uploaded"]);
  expect(upload).toHaveBeenCalledTimes(2);
});

it("doesn't resend a refused file, and carries on with the rest", async () => {
  const upload = vi.fn(async ({ file }: { file: File }) => {
    if (file.name === "p0.jpg") throw new ApiError("That file is too large.", 413);
    return "ok";
  });
  const q = new UploadQueue<string>({ upload });
  q.add(files(3));
  await settle();
  expect(states(q)).toEqual(["failed", "uploaded", "uploaded"]);
  expect(q.getSnapshot().uploads[0]).toMatchObject({ error: "That file is too large.", retryable: false, attempts: 1 });
  q.retryFailed();
  await settle();
  expect(upload).toHaveBeenCalledTimes(3);
});

it("gives up after three tries, then retries on request", async () => {
  let down = true;
  const upload = vi.fn(async () => {
    if (down) throw new ApiError("busy", 503);
    return "ok";
  });
  const q = new UploadQueue<string>({ upload });
  q.add(files(1));
  await settle();
  expect(states(q)).toEqual(["failed"]);
  expect(upload).toHaveBeenCalledTimes(3);
  down = false;
  q.retryFailed();
  await settle();
  expect(states(q)).toEqual(["uploaded"]);
});

it("finishes current uploads when paused and starts the rest on resume", async () => {
  const q = new UploadQueue<string>({ upload: async () => "ok", concurrency: 1 });
  q.add(files(3));
  q.pause();
  await settle();
  expect(states(q)).toEqual(["uploaded", "waiting", "waiting"]);
  q.resume();
  await settle();
  expect(states(q)).toEqual(["uploaded", "uploaded", "uploaded"]);
});

it("stops unfinished uploads on cancel and lets them be added again", async () => {
  const signals: AbortSignal[] = [];
  const q = new UploadQueue<string>({
    concurrency: 2,
    upload: ({ file }, signal) => {
      signals.push(signal);
      return file.name === "p0.jpg" ? Promise.resolve("ok") : new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    },
  });
  q.add(files(5));
  await settle();
  const started = signals.length;
  q.cancel();
  await settle();
  expect(states(q)).toEqual(["uploaded"]);
  expect(signals).toHaveLength(started);
  expect(signals.slice(1).every((s) => s.aborted)).toBe(true);
  expect(q.active).toBe(false);
  expect(q.add(files(5)).added).toBe(4);
});
