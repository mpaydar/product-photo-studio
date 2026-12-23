import type { StudioPhoto } from "./photos";

/**
 * Honest progress: what is really happening to a photo, in one line.
 * Steps come only from the server; without them the line says what it knows. Never a countdown, never a guessed
 * percentage. One clock, from when the seller added the photo, because that is the wait they feel.
 */

/** After this long the line says so, and offers to keep the original background. */
export const SLOW_MS = 90_000;
/** News of a finished cutout arrives within this while the page is watching (one status check, plus a margin). */
const WATCHED_LAG_MS = 5000;
/** How long "Background removed in 34 s" stays before the usual status. */
export const DONE_MS = 2000;

export type Bar =
  | { kind: "bytes"; fraction: number }
  /** Working, length unknown */
  | { kind: "moving" }
  /** Waiting in line */
  | { kind: "dots" }
  | { kind: "full" }
  | { kind: "none" };

export interface ProgressLine {
  text: string;
  bar: Bar;
  warn: boolean;
  /** Buttons to offer, in order. */
  actions: ("retry" | "keep")[];
  /** For screen readers: said once when it changes, without the clock. */
  announce: string;
}

/** "6 s", "1 min 40 s". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
}

const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1);

/** The line for one photo, or null when there is nothing to say. `arrivedAt`: when its cutout arrived in this page. */
export function progressLine(photo: StudioPhoto, now: number, arrivedAt?: number): ProgressLine | null {
  const since = photo.addedAt ?? photo.startedAt ?? now;
  const elapsed = Math.max(0, now - since);
  const line = (text: string, bar: Bar, announce = text, actions: ProgressLine["actions"] = [], warn = false): ProgressLine =>
    ({ text, bar, warn, actions, announce });

  switch (photo.status) {
    case "uploading": {
      const { sent, size } = photo;
      // Between tries, or waiting for a connection
      if (photo.note) return line(photo.note, { kind: "dots" }, undefined, [], true);
      if (size && sent !== undefined) return line(`Uploading… ${mb(Math.min(sent, size))} of ${mb(size)} MB`, { kind: "bytes", fraction: Math.min(1, sent / size) }, "Uploading");
      return line("Uploading…", { kind: "moving" });
    }
    case "failed":
      // Without an id the upload failed: its own message says why. A failed cutout says it plainly.
      if (!photo.imageId) return line(photo.error ?? "Couldn't upload this photo.", { kind: "none" }, undefined, ["retry"], true);
      return line("Couldn't remove the background.", { kind: "none" }, undefined, ["retry", "keep"], true);
    case "waiting":
    case "removing": {
      if (elapsed >= SLOW_MS) {
        return line(`Taking longer than usual. Still working… ${duration(elapsed)}`, { kind: "moving" }, "Taking longer than usual. Still working.", ["keep"]);
      }
      if (photo.status === "waiting" || photo.stage === "queued") {
        if (photo.waitReason === "low_memory") return line(`Waiting for the server to have room… ${duration(elapsed)}`, { kind: "dots" }, "Waiting for the server to have room");
        const ahead = photo.ahead ?? 0;
        if (ahead > 0) return line(`Waiting: ${ahead} ${ahead === 1 ? "photo" : "photos"} ahead`, { kind: "dots" });
        // Nothing ahead: it's about to start, and "Waiting…" alone reads as stuck
        return line("Starting…", { kind: "dots" });
      }
      if (photo.stage === "finding") return line(`Finding the item… ${duration(elapsed)}`, { kind: "moving" }, "Finding the item");
      if (photo.stage === "edges") return line(`Cleaning the edges… ${duration(elapsed)}`, { kind: "moving" }, "Cleaning the edges");
      return line(`Removing the background… ${duration(elapsed)}`, { kind: "moving" }, "Removing the background");
    }
    case "ready": {
      if (arrivedAt === undefined || now - arrivedAt >= DONE_MS || photo.stopped) return null;
      // On the counter's clock, so the two never disagree: while the page watched, the counter ran until the news
      // arrived (a few seconds after the server finished), so that is the time. Away longer (a locked phone), the
      // server's own finish time is the true one.
      const end = photo.finishedAt !== undefined && arrivedAt - photo.finishedAt > WATCHED_LAG_MS ? photo.finishedAt : arrivedAt;
      const took = duration(Math.max(0, end - since));
      return line(`Background removed in ${took}`, { kind: "full" }, "Background removed");
    }
  }
}

export interface BatchLine {
  text: string;
  /** One per photo, in order. */
  segments: ("ready" | "failed" | "working")[];
  /** Some photos haven't started, so Stop would leave them out. */
  waiting: number;
}

/** The line for several photos added together, while any is unfinished or failed; null otherwise. */
export function batchLine(photos: StudioPhoto[]): BatchLine | null {
  if (photos.length < 2) return null;
  const segments = photos.map((p) => (p.status === "ready" ? "ready" : p.status === "failed" ? "failed" : "working") as BatchLine["segments"][number]);
  const ready = segments.filter((s) => s === "ready").length;
  const failed = segments.filter((s) => s === "failed").length;
  if (ready === photos.length) return null;
  return {
    text: `Removing backgrounds: ${ready} of ${photos.length} ready${failed > 0 ? ` · ${failed} failed` : ""}`,
    segments,
    waiting: photos.filter((p) => p.status === "waiting").length,
  };
}
