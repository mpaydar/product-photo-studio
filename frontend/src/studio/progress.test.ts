import { describe, expect, it } from "vitest";
import type { StudioPhoto } from "./photos";
import { batchLine, duration, progressLine } from "./progress";

const T = 1_000_000;
const photo = (p: Partial<StudioPhoto>): StudioPhoto => ({ key: "k", name: "a.jpg", status: "removing", addedAt: T, ...p });

describe("duration", () => {
  it("says seconds, then minutes and seconds", () => {
    expect(duration(6400)).toBe("6 s");
    expect(duration(100_000)).toBe("1 min 40 s");
    expect(duration(120_000)).toBe("2 min");
  });
});

describe("one photo", () => {
  it("shows real bytes while uploading", () => {
    const l = progressLine(photo({ status: "uploading", sent: 2_100_000, size: 3_400_000 }), T)!;
    expect(l.text).toBe("Uploading… 2.1 of 3.4 MB");
    expect(l.bar).toEqual({ kind: "bytes", fraction: 2.1 / 3.4 });
  });
  it("counts the photos really ahead, without a clock", () => {
    expect(progressLine(photo({ status: "waiting", ahead: 1 }), T + 5000)!.text).toBe("Waiting: 1 photo ahead");
    expect(progressLine(photo({ status: "waiting", ahead: 3 }), T)!.text).toBe("Waiting: 3 photos ahead");
    expect(progressLine(photo({ status: "waiting" }), T)!.text).toBe("Starting…");
  });
  it("waits for room without a count", () => {
    expect(progressLine(photo({ status: "waiting", waitReason: "low_memory", ahead: 2 }), T + 12_000)!.text).toBe("Waiting for the server to have room… 12 s");
  });
  it("names the server's step, timed from when the photo was added", () => {
    expect(progressLine(photo({ stage: "finding", startedAt: T + 5000 }), T + 6000)!.text).toBe("Finding the item… 6 s");
    expect(progressLine(photo({ stage: "edges" }), T + 21_000)!.text).toBe("Cleaning the edges… 21 s");
  });
  it("never invents a step", () => {
    expect(progressLine(photo({}), T + 18_000)!.text).toBe("Removing the background… 18 s");
  });
  it("says so after 90 s and offers the original background", () => {
    const l = progressLine(photo({ stage: "finding" }), T + 100_000)!;
    expect(l.text).toBe("Taking longer than usual. Still working… 1 min 40 s");
    expect(l.actions).toEqual(["keep"]);
  });
  it("says how long it took for 2 s, on the same clock", () => {
    const done = photo({ status: "ready", finishedAt: T + 34_000 });
    expect(progressLine(done, T + 35_000, T + 35_000)!.text).toBe("Background removed in 35 s");
    expect(progressLine(done, T + 37_100, T + 35_000)).toBeNull();
    expect(progressLine(done, T + 35_000)).toBeNull();
  });
  it("never shows a done time below the counter the seller just saw", () => {
    // The server finished at 7 s; the page heard at 9 s, with the counter at 9 s
    expect(progressLine(photo({ status: "ready", finishedAt: T + 7000 }), T + 9000, T + 9000)!.text).toBe("Background removed in 9 s");
  });
  it("uses the server's finish time when the page was away", () => {
    expect(progressLine(photo({ status: "ready", finishedAt: T + 34_000 }), T + 300_000, T + 300_000)!.text).toBe("Background removed in 34 s");
  });
  it("never says Check the edges without the server's flag", () => {
    expect(progressLine(photo({ status: "ready", finishedAt: T + 1000 }), T + 1000, T + 1000)!.text).not.toMatch(/edges/);
  });
  it("offers to try again or keep the background when the cutout fails", () => {
    const l = progressLine(photo({ status: "failed", imageId: "i", error: "x" }), T)!;
    expect(l.text).toBe("Couldn't remove the background.");
    expect(l.actions).toEqual(["retry", "keep"]);
    expect(l.warn).toBe(true);
  });
  it("keeps an upload's own reason", () => {
    expect(progressLine(photo({ status: "failed", error: "That file is too large." }), T)!.text).toBe("That file is too large.");
  });
});

describe("several photos", () => {
  it("counts ready and failed, one segment each in place", () => {
    const photos = [photo({ status: "ready" }), photo({ status: "failed", imageId: "i" }), photo({ status: "removing" }), photo({ status: "waiting" })];
    const b = batchLine(photos)!;
    expect(b.text).toBe("Removing backgrounds: 1 of 4 ready · 1 failed");
    expect(b.segments).toEqual(["ready", "failed", "working", "working"]);
    expect(b.waiting).toBe(1);
  });
  it("says nothing for one photo, or when all are ready", () => {
    expect(batchLine([photo({})])).toBeNull();
    expect(batchLine([photo({ status: "ready" }), photo({ status: "ready" })])).toBeNull();
  });
});
