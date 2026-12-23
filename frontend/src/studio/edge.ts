import { ApiError, postJson, request } from "../lib/http";
import type { EditState } from "../editor/editState";
import type { Box, TapPoint } from "./select";

/**
 * Edge in Fix cutout: the seller paints a band along an unclear edge and the server finds the line inside it
 * (UX's edge-brush spec, 2026-12-22, §1.1 measured by Accuracy). No preview: one result after a shimmer.
 */
export type EdgeSize = "S" | "M" | "L";
/** Band widths in pixels of the 1600 px output; the server scales them to the photo (and keeps 24–128). */
export const EDGE_WIDTH: Record<EdgeSize, number> = { S: 32, M: 48, L: 64 };
/** Strokes are sent together once painting stops for this long, or on Refine now or Done. */
export const EDGE_PAUSE_MS = 1500;
/** Until real refines say otherwise (Accuracy measured about 6.2 s on moeserver). */
export const EDGE_FIRST_GUESS_S = 7;
const POLL_MS = 700;

/** A painted band: points as fractions of the unturned photo, as for brush strokes. */
export interface EdgeStroke {
  points: TapPoint[];
  size: EdgeSize;
}

export type EdgeState = "queued" | "running" | "done" | "undecided" | "failed";

export interface EdgeJob {
  job_id: string;
  state: EdgeState;
  ahead?: number | null;
  /** The new cutout revision, once done. */
  revision?: number | null;
  /** The revision it was applied on top of: Undo goes back to it. */
  base_revision?: number | null;
  /** Share of the band that changed. */
  changed?: number | null;
  box?: Box | null;
  /** "quick" when the model couldn't get memory and the simple method ran instead. */
  method?: "refine" | "quick" | null;
  seconds?: number | null;
  error?: { code: string; message: string } | null;
}

const base = (imageId: string) => `/api/images/${encodeURIComponent(imageId)}/edge`;

/** The server wants cutout pixels; the app keeps fractions of the photo. */
export function edgeBody(revision: number, strokes: EdgeStroke[], size: { width: number; height: number }) {
  return {
    revision,
    strokes: strokes.map((s) => ({
      points: s.points.map(([x, y]) => [Math.round(x * size.width), Math.round(y * size.height)]),
      width: EDGE_WIDTH[s.size],
    })),
  };
}

export async function startEdge(imageId: string, body: ReturnType<typeof edgeBody>): Promise<EdgeJob> {
  return (await postJson(base(imageId), body)).json();
}

export async function edgeJob(imageId: string, jobId: string): Promise<EdgeJob> {
  return (await request(`${base(imageId)}/${encodeURIComponent(jobId)}`)).json();
}

/**
 * Sends the strokes and follows the job until it ends. A job lost to a server restart is sent once more.
 * `onState` hears queued and running, for the shimmer's words.
 */
export async function refineEdge(
  imageId: string, body: ReturnType<typeof edgeBody>, onState: (job: EdgeJob) => void, wait = (ms: number) => new Promise((r) => setTimeout(r, ms)),
): Promise<EdgeJob> {
  let job = await startEdge(imageId, body);
  let resent = false;
  for (;;) {
    onState(job);
    if (job.state === "done" || job.state === "undecided" || job.state === "failed") return job;
    await wait(POLL_MS);
    try {
      job = await edgeJob(imageId, job.job_id);
    } catch (err) {
      if (!resent && err instanceof ApiError && err.status === 404 && err.code === "edge_job_expired") {
        resent = true;
        job = await startEdge(imageId, body);
        continue;
      }
      throw err;
    }
  }
}

/** Less than this share of the band changing sides is a small change (docs/edge-brush-api.md): about 1 px of an M band. */
export const SMALL_CHANGE = 0.02;

/** The message after a refine (UX §6 and §1.1). `far`: no band was near the cutout's outline. */
export function edgeMessage(job: EdgeJob, far = false): { text: string; undo: boolean; grey: boolean } {
  if (job.state === "failed") return { text: job.error?.message ?? "The edge couldn't be refined. Please try again.", undo: false, grey: true };
  if (far) {
    const applied = job.state === "done" && (job.changed ?? 0) > 0;
    // A real change is named: it may be a part the first cutout missed, or a mistake to undo
    const what = applied && job.changed! >= SMALL_CHANGE ? "That changed a spot away from the outline." : "That's away from the outline.";
    return { text: `${what} Paint along the item's edge.`, undo: applied, grey: !applied };
  }
  if (job.state === "undecided") return { text: "This edge is hard to tell apart. Use Bring back or Erase here.", undo: false, grey: true };
  const changed = job.changed ?? 0;
  if (changed <= 0) return { text: "No clearer edge found here. Try a smaller size, or use Bring back or Erase.", undo: false, grey: true };
  if (job.method === "quick") return { text: "Quick refine used. Try again later for a finer edge.", undo: true, grey: false };
  if (changed < SMALL_CHANGE) return { text: "A small change.", undo: true, grey: false };
  return { text: "Edge refined.", undo: true, grey: false };
}

/** "Refining… about 7 s": a running estimate from recent refines, never a fixed number. */
export function edgeEstimate(recent: number[]): number {
  if (recent.length === 0) return EDGE_FIRST_GUESS_S;
  const last = recent.slice(-5);
  return Math.max(1, Math.round(last.reduce((a, b) => a + b, 0) / last.length));
}

export type EdgeOutcome =
  /** Into the open editor, as one undo step. */
  | { kind: "apply"; state: EditState }
  /** A newer cutout was made meanwhile (a tap, Erase applied, Undo): the same strokes go again, on top of it. */
  | { kind: "again" }
  /** The seller left the photo: into its saved edit. */
  | { kind: "save"; state: EditState }
  | { kind: "nothing" };

/**
 * What a finished refine does. `sent` is the cutout revision the strokes were sent with; `open` the editor's state
 * when it's still open on this photo, `saved` the photo's saved edit when it isn't.
 */
export function edgeOutcome(job: EdgeJob, sent: number, where: { open: EditState } | { saved: EditState | undefined }): EdgeOutcome {
  if (job.state !== "done" || !job.revision || (job.changed ?? 0) <= 0) return { kind: "nothing" };
  const revision = job.revision;
  const withResult = (s: EditState): EditState => ({ ...s, source: { ...s.source, removeBackground: true, cutoutRevision: revision } });
  if ("open" in where) return where.open.source.cutoutRevision === sent ? { kind: "apply", state: withResult(where.open) } : { kind: "again" };
  // Changed elsewhere since, or deleted: nothing is overwritten
  return where.saved && where.saved.source.cutoutRevision === sent ? { kind: "save", state: withResult(where.saved) } : { kind: "nothing" };
}

/** The server's check of a cutout's outline (Accuracy's, no model): where the item and the surface look alike. */
export interface EdgeCheck {
  /** The cutout revision it belongs to. */
  revision: number;
  share: number;
  /** Suggest "Check the edges" (12% of the outline or more). */
  check: boolean;
  /** Longest first, at most 5. Points in the photo's own pixels. */
  stretches: { points: [number, number][]; luminance: number; /** Dark, with a much brighter inside: a lit screen's rim. */ bright_inside?: boolean }[];
}

/** What the edge card offers (UX smart camera §9.3): its words, a low-key retake, or Fix the rim. */
export interface EdgeOffer {
  text: string;
  /** Phones and tablets only: the label of the plain "retake" button. */
  retake?: string;
  /** The computer's muted line, where a retake would help. */
  tip?: string;
  /** A screen's dark rim: [Fix the rim] instead of [Check the edges]. */
  rim?: boolean;
}

const LIGHT = 0.8;

/**
 * The card for a flagged outline. `screenOn` comes from the shot (Items' shot list); undefined until a photo has
 * a shot, and then no retake where a stretch looks like a lit screen's rim, and no rim card (Backend's advice).
 */
export function edgeOffer(check: EdgeCheck, { camera, screenOn }: { camera: boolean; screenOn?: boolean }): EdgeOffer {
  const lums = check.stretches.map((s) => s.luminance);
  const rimLike = check.stretches.some((s) => s.bright_inside);
  if (screenOn && rimLike) return { text: "The dark rim blends into the bright screen.", rim: true };
  const first = lums[0] ?? 0.5;
  const kind = first < DARK ? "dark" : first > LIGHT ? "light" : "mid";
  const both = lums.some((l) => l < DARK) && lums.some((l) => l > LIGHT);
  // A retake on paper made screens worse, and paper fights an item with both dark and very light parts
  const offer = kind !== "mid" && !both && screenOn !== true && !(screenOn === undefined && rimLike);
  if (!offer) return { text: edgeCheckLine(check) };
  if (!camera) return { text: edgeCheckLine(check), tip: "Tip: a retake on a contrasting surface fixes this best." };
  return kind === "dark"
    ? { text: "Dark edges blend into this surface. Check the edges, or retake it on a sheet of paper for a cleaner edge.", retake: "Retake on paper" }
    : { text: "Light edges blend into this surface. Check the edges, or retake it on a dark cloth for a cleaner edge.", retake: "Retake on a dark cloth" };
}

/** Below this the item is dark on a dark surface, and the line says so. */
const DARK = 0.25;

/** "Check the edges" names what's wrong in the seller's words. */
export function edgeCheckLine(check: EdgeCheck): string {
  // The smart camera's after-shot says the same (UX smart camera §9.1)
  return (check.stretches[0]?.luminance ?? 1) < DARK
    ? "Dark edges on a dark surface can get cut off. Check the edges."
    : "Some edges blend into the background and can get cut off. Check the edges.";
}

/** The flagged stretches as M bands, already painted (UX edge brush §4). */
export function stretchBands(check: EdgeCheck, photo: { width: number; height: number }): EdgeStroke[] {
  return check.stretches
    .filter((s) => s.points.length > 0)
    .map((s) => ({ size: "M" as const, points: s.points.map(([x, y]): TapPoint => [x / photo.width, y / photo.height]) }));
}

/** Opaque or not at fractions of the photo, from a small copy of the cutout's alpha. */
export interface AlphaMap {
  width: number;
  height: number;
  /** One byte a pixel, 0 to 255. */
  alpha: Uint8ClampedArray;
  /** 0 black to 1 white, a pixel. */
  light?: Float32Array;
}

const maps = new WeakMap<object, AlphaMap>();
/** A 256 px copy of a cutout's alpha and brightness, made once per picture. Undefined if it can't be read. */
export function cutoutMap(picture: { image: CanvasImageSource; width: number; height: number }): AlphaMap | undefined {
  const known = maps.get(picture.image as object);
  if (known) return known;
  try {
    const scale = Math.min(1, 256 / Math.max(picture.width, picture.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(picture.width * scale));
    c.height = Math.max(1, Math.round(picture.height * scale));
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(picture.image, 0, 0, c.width, c.height);
    const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
    const alpha = new Uint8ClampedArray(c.width * c.height);
    const light = new Float32Array(c.width * c.height);
    for (let i = 0; i < alpha.length; i++) {
      alpha[i] = rgba[i * 4 + 3];
      light[i] = (0.2126 * rgba[i * 4] + 0.7152 * rgba[i * 4 + 1] + 0.0722 * rgba[i * 4 + 2]) / 255;
    }
    const map = { width: c.width, height: c.height, alpha, light };
    maps.set(picture.image as object, map);
    return map;
  } catch {
    return undefined;
  }
}

/** The mean brightness of the item's own rim: opaque pixels next to a transparent one. */
export function outlineLuminance(map: AlphaMap): number | undefined {
  if (!map.light) return undefined;
  let sum = 0;
  let n = 0;
  const { width: w, height: h, alpha } = map;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (alpha[i] < 128) continue;
      if (alpha[i - 1] < 128 || alpha[i + 1] < 128 || alpha[i - w] < 128 || alpha[i + w] < 128) {
        sum += map.light[i];
        n++;
      }
    }
  }
  return n > 0 ? sum / n : undefined;
}

/** UX edge brush §7: the backdrop the rim stands out against. Bright rims (a silver lid, white earbuds) on Dark. */
export function autoBackdrop(luminance: number | undefined): "light" | "dark" {
  return luminance !== undefined && luminance > 0.6 ? "dark" : "light";
}

/**
 * The stroke runs along the cutout's outline: at some point both the item and the removed part lie within
 * `reach` (a fraction of the photo's longer side). Points are x, y, x, y… as fractions of the photo.
 */
export function alongOutline(points: number[], map: AlphaMap, reach = 0.02): boolean {
  const r = Math.max(1, Math.round(reach * Math.max(map.width, map.height)));
  let near = 0;
  let count = 0;
  for (let i = 0; i + 1 < points.length; i += 2) {
    count++;
    const cx = Math.round(points[i] * (map.width - 1));
    const cy = Math.round(points[i + 1] * (map.height - 1));
    let inside = false;
    let outside = false;
    for (let dy = -r; dy <= r && !(inside && outside); dy += Math.max(1, r >> 1)) {
      for (let dx = -r; dx <= r; dx += Math.max(1, r >> 1)) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        if (map.alpha[y * map.width + x] >= 128) inside = true;
        else outside = true;
      }
    }
    if (inside && outside) near++;
  }
  // Mostly along it: a stroke that only crosses the outline once is cleaning, not edging
  return count > 0 && near / count >= 0.6;
}

/**
 * Every band is far from the cutout's outline: none comes within its own width of it (the band reaches half its
 * width, and as much again is allowed for a hand that's a little off). False when the cutout has no outline.
 */
export function farFromOutline(strokes: EdgeStroke[], map: AlphaMap): boolean {
  const { width: w, height: h, alpha } = map;
  const outline: [number, number][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const item = alpha[i] >= 128;
      if ((x + 1 < w && alpha[i + 1] >= 128 !== item) || (y + 1 < h && alpha[i + w] >= 128 !== item)) outline.push([x + 0.5, y + 0.5]);
    }
  }
  if (outline.length === 0 || strokes.length === 0) return false;
  return strokes.every(({ points, size }) => {
    // One pixel more for the small map's rounding
    const reach = (EDGE_WIDTH[size] / 1600) * Math.max(w, h) + 1;
    return points.every(([px, py], n) => {
      const [qx, qy] = points[n + 1] ?? [px, py];
      const ax = px * w;
      const ay = py * h;
      const dx = qx * w - ax;
      const dy = qy * h - ay;
      const length = dx * dx + dy * dy;
      return outline.every(([x, y]) => {
        const t = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
        return Math.hypot(x - ax - t * dx, y - ay - t * dy) > reach;
      });
    });
  });
}

/** UX edge brush §5: 3 Erase or Bring back strokes along the outline in one visit suggest Edge, once a device. */
export const NUDGE_AFTER = 3;
export const NUDGE_KEY = "studio.edgeNudge";
