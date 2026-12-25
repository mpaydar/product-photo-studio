import { TIPS, type CheckAnswer, type Frame, type ShotCheck } from "./checks";

/**
 * The live shot checks, as Accuracy defines them (LIVE-CHECKS.md, `live_metrics()` in tools/camq/faults.py):
 * every number on a frame 320 px on its long side (CHECK_PX), because the thresholds only hold there.
 * Habibi's piece improves or replaces these through the same ShotCheck shape. The thresholds (LIMITS) are
 * provisional, from Accuracy's first photo: blur is the one fault seen to hurt the cutout; light tips are gentle.
 */
export const CHECK_PX = 320;

/** At most 10 frames a second; 5 when the checks average over SLOW_MS a frame, back at 10 under FAST_MS. */
export const CHECK_MS = 100;
export const SLOW_MS = 8;
const FAST_MS = 5;
/** The next wait, from a running average of the checks' time a frame (updated in `pace`). */
export function nextPace(pace: { avg: number; every: number }, took: number): number {
  pace.avg = pace.avg ? pace.avg * 0.8 + took * 0.2 : took;
  if (pace.avg > SLOW_MS) return CHECK_MS * 2;
  if (pace.avg < FAST_MS) return CHECK_MS;
  return pace.every;
}

export interface Look {
  /** Variance of the Laplacian over the centre box (20–80%). */
  sharp: number;
  /**
   * The same along each axis: the variance of the second difference across x and across y. A smear (motion blur)
   * keeps edges along it, so the isotropic number misses it; the weaker axis doesn't.
   */
  sharpX: number;
  sharpY: number;
  /** Mean brightness, 0–255. */
  luma: number;
  /** Share of pixels at 250 or more. */
  clip: number;
  /** Share of the item's pixels at 250 or more. */
  glare: number;
  /** Median colour distance (Lab) from the background over the core box (35–65%). */
  contrast: number;
  /** Clutter all round: the third busiest side of the ring (90th percentile of the distance from its median). */
  busy: number;
  /** Share of the frame that is item: the blob joined to the core box, not every pixel unlike the ring. */
  size: number;
  /** The blob's share of each edge strip: left, top, right, bottom. */
  edges: [number, number, number, number];
  /** The blob's mean colour distance from the background: how clearly it stands out. */
  distinct: number;
  /** How solid the blob is: its share of its own bounding box (scattered specks are low). */
  solid: number;
}

// sRGB to CIELAB (D65), on 32768 quantised colours (5 bits a channel: the fg cut and the contrast limit are only a
// few dE apart, so the table mustn't move them; Accuracy)
const LAB = (() => {
  const t = new Float32Array(32768 * 3);
  const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const f = (v: number) => (v > 216 / 24389 ? Math.cbrt(v) : (24389 / 27 * v + 16) / 116);
  const level = (q: number) => (q * 255) / 31;
  for (let q = 0; q < 32768; q++) {
    const r = lin(level((q >> 10) & 31)), g = lin(level((q >> 5) & 31)), b = lin(level(q & 31));
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b), z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    t[q * 3] = 116 * y - 16; t[q * 3 + 1] = 500 * (x - y); t[q * 3 + 2] = 200 * (y - z);
  }
  return t;
})();
const quant = (d: Uint8ClampedArray, i: number) => ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
/** A percentile in quarter steps from lo to hi, by counting (no sort: this runs 10 times a second). */
function pct(a: ArrayLike<number>, p: number, lo = -128, hi = 128): number {
  const bins = new Uint32Array((hi - lo) * 4 + 1);
  for (let i = 0; i < a.length; i++) bins[Math.max(0, Math.min(bins.length - 1, Math.round((a[i] - lo) * 4)))]++;
  const want = Math.min(a.length - 1, Math.floor(p * a.length));
  for (let i = 0, seen = 0; i < bins.length; i++) { seen += bins[i]; if (seen > want) return lo + i / 4; }
  return 0;
}
const median = (a: ArrayLike<number>, lo?: number, hi?: number) => (a.length ? pct(a, 0.5, lo, hi) : 0);

export function look(f: Frame): Look {
  const { data: d, width: w, height: h } = f;
  const n = w * h;
  const Y = new Float32Array(n), L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  let lsum = 0, clip = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    Y[p] = y; lsum += y;
    if (y >= 250) clip++;
    const q = quant(d, i) * 3;
    L[p] = LAB[q]; A[p] = LAB[q + 1]; B[p] = LAB[q + 2];
  }
  const at = (r: number, c: number) => Y[Math.min(h - 1, Math.max(0, r)) * w + Math.min(w - 1, Math.max(0, c))];
  // Sharpness over the centre box
  let s = 0, sq = 0, k = 0, sx = 0, sxq = 0, sy = 0, syq = 0;
  for (let r = Math.floor(h * 0.2); r < Math.ceil(h * 0.8); r++) {
    for (let c = Math.floor(w * 0.2); c < Math.ceil(w * 0.8); c++) {
      const y = Y[r * w + c];
      const dx = at(r, c - 1) + at(r, c + 1) - 2 * y, dy = at(r - 1, c) + at(r + 1, c) - 2 * y;
      const v = dx + dy;
      s += v; sq += v * v; sx += dx; sxq += dx * dx; sy += dy; syq += dy * dy; k++;
    }
  }
  // The background: the ring's median Lab
  const ring = Math.max(2, Math.round(0.06 * Math.min(h, w)));
  const inRing = (r: number, c: number) => r < ring || r >= h - ring || c < ring || c >= w - ring;
  const rl: number[] = [], ra: number[] = [], rb: number[] = [];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (inRing(r, c)) { const p = r * w + c; rl.push(L[p]); ra.push(A[p]); rb.push(B[p]); }
  const bg = [median(rl), median(ra), median(rb)];
  const dE = new Float32Array(n);
  let fg = 0, fgClip = 0;
  for (let p = 0; p < n; p++) {
    const e = Math.hypot(L[p] - bg[0], A[p] - bg[1], B[p] - bg[2]);
    dE[p] = e;
    if (e > 15) { fg++; if (Y[p] >= 250) fgClip++; }
  }
  const core: number[] = [];
  for (let r = Math.floor(h * 0.35); r < Math.ceil(h * 0.65); r++) for (let c = Math.floor(w * 0.35); c < Math.ceil(w * 0.65); c++) core.push(dE[r * w + c]);
  // The item: the fg pixels joined (4-neighbours) to those in the core box. Clutter at the edges of a room
  // differs from the ring's median too, but isn't joined to the item, so it isn't the item
  const blob = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0, blobN = 0, blobClip = 0, blobE = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let r = Math.floor(h * 0.35); r < Math.ceil(h * 0.65); r++) {
    for (let c = Math.floor(w * 0.35); c < Math.ceil(w * 0.65); c++) {
      const p = r * w + c;
      if (dE[p] > 15 && !blob[p]) { blob[p] = 1; queue[tail++] = p; }
    }
  }
  while (head < tail) {
    const p = queue[head++];
    blobN++; blobE += dE[p]; if (Y[p] >= 250) blobClip++;
    const r = (p / w) | 0, c = p - r * w;
    if (c < x0) x0 = c; if (c > x1) x1 = c; if (r < y0) y0 = r; if (r > y1) y1 = r;
    if (c > 0 && !blob[p - 1] && dE[p - 1] > 15) { blob[p - 1] = 1; queue[tail++] = p - 1; }
    if (c < w - 1 && !blob[p + 1] && dE[p + 1] > 15) { blob[p + 1] = 1; queue[tail++] = p + 1; }
    if (r > 0 && !blob[p - w] && dE[p - w] > 15) { blob[p - w] = 1; queue[tail++] = p - w; }
    if (r < h - 1 && !blob[p + w] && dE[p + w] > 15) { blob[p + w] = 1; queue[tail++] = p + w; }
  }
  // Busy: clutter all round. Each side of the ring's spread (90th percentile of the distance from the ring's
  // median); busy is the third busiest side, so an item running off one or two edges isn't clutter
  const side = (r0: number, r1: number, c0: number, c1: number) => {
    const v: number[] = [];
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) v.push(dE[r * w + c]);
    return v.length ? pct(v, 0.9, 0, 256) : 0;
  };
  const sides = [side(0, h, 0, ring), side(0, ring, 0, w), side(0, h, w - ring, w), side(h - ring, h, 0, w)].sort((x, y) => y - x);
  const e = Math.max(1, Math.round(0.03 * Math.min(h, w)));
  const strip = (r0: number, r1: number, c0: number, c1: number) => {
    let hit = 0, all = 0;
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) { all++; if (blob[r * w + c]) hit++; }
    return all ? hit / all : 0;
  };
  return {
    sharp: k ? sq / k - (s / k) ** 2 : 0,
    sharpX: k ? sxq / k - (sx / k) ** 2 : 0,
    sharpY: k ? syq / k - (sy / k) ** 2 : 0,
    luma: lsum / n,
    clip: clip / n,
    glare: blobN ? blobClip / blobN : fg ? fgClip / fg : 0,
    contrast: median(core, 0, 256),
    busy: sides[2],
    size: blobN / n,
    edges: [strip(0, h, 0, e), strip(0, e, 0, w), strip(0, h, w - e, w), strip(h - e, h, 0, w)],
    distinct: blobN ? blobE / blobN : 0,
    solid: blobN ? blobN / ((x1 - x0 + 1) * (y1 - y0 + 1)) : 0,
  };
}

/**
 * Provisional, from Accuracy's first photos and the tester's 10 stills; Accuracy checks them on its stand-ins.
 * - Blur, judged only in usable light (luma 50+; below, the Laplacian dies and it's the light hint instead):
 *   the sharpness, scaled up for light under mid-grey (by (128/luma)², never down for a bright frame), under
 *   100; or under 20% of the sharpest in the last 2 s; or one axis under 0.05 of the other (a smear along one
 *   direction: the tester's 25 px motion still reads 0.016, sharp stills 0.16 to 0.5).
 * - The background is busy when the third busiest side of the ring has a 90th-percentile distance over 20
 *   (the tester's rooms read 23 to 38, plain tables 0): then the item's size and edges can't be judged, and
 *   there's only the quiet "a plain background helps".
 * - Blends in: the core under 12 from the background, or the item found but only faintly different (its mean
 *   distance under 30; sharp stills read 44 to 46, the dark-grey table 26).
 */
export const LIMITS = {
  sharp: 100, sharpShare: 0.2, sharpWindowMs: 2000, sharpRatio: 0.05, sharpLight: 50,
  dark: 40, bright: 220, clip: 0.25, glare: 0.04,
  contrast: 12, faint: 30, size: 0.12, edge: 0.15, busy: 20, distinct: 25, solid: 0.5,
};

const busy = (l: Look) => l.busy > LIMITS.busy;
const blownOut = (l: Look) => l.luma > LIMITS.bright || l.clip > LIMITS.clip;
/**
 * Small: a clearly distinct, solid item (its own mean distance 25+, half its box or more) found joined to the centre (1%+ of the frame) but
 * under LIMITS.size of it, in usable light. A quiet framing tip (Accuracy: a 2% item still cut out well). When
 * it's barely found because it blends in or the light is blown out, that's the hint instead, never "small".
 */
const small = (l: Look) => !busy(l) && !blownOut(l) && l.size >= 0.01 && l.size < LIMITS.size && l.distinct >= LIMITS.distinct && l.solid >= LIMITS.solid;
/** Blends in: the core close to the background, or the item only faintly different (not a small, clear item), or a busy ring. */
const blends = (l: Look) => busy(l) || (!small(l) && !blownOut(l) && (l.contrast < LIMITS.contrast || (l.size >= 0.01 && l.distinct < LIMITS.faint)));
const answer = (id: keyof typeof TIPS, bad: boolean, tip: string = TIPS[id]): CheckAnswer => (bad ? { id, ok: false, tip } : { id, ok: true });
export const BUSY_TIP = "A plain background helps";

/** The checks, sharing one look a frame (the screen runs them on the same frame, one after another). */
export function shotChecks(now: () => number = () => performance.now()): ShotCheck[] {
  let last: { frame: Frame; look: Look } | undefined;
  const at = (f: Frame) => (last?.frame === f ? last.look : (last = { frame: f, look: look(f) }).look);
  let best: { sharp: number; at: number }[] = [];
  const blurry = (l: Look) => {
    // Too dark to tell: the light hint says what to do
    if (l.luma < LIMITS.sharpLight) return false;
    const t = now();
    // Less light, smaller differences: scaled up under mid-grey, never down
    const sharp = l.sharp * Math.max(1, (128 / l.luma) ** 2);
    best = best.filter((b) => t - b.at <= LIMITS.sharpWindowMs);
    best.push({ sharp, at: t });
    const top = Math.max(...best.map((b) => b.sharp));
    const weak = Math.min(l.sharpX, l.sharpY), strong = Math.max(l.sharpX, l.sharpY);
    return sharp < LIMITS.sharp || sharp < top * LIMITS.sharpShare || (strong > 0 && weak / strong < LIMITS.sharpRatio);
  };
  return [
    { id: "blur", run: (f) => answer("blur", blurry(at(f))) },
    // The item reaching an edge, not any pixel unlike the ring; a busy room can't be judged
    { id: "cut-off", run: (f) => { const l = at(f); return answer("cut-off", !busy(l) && Math.max(...l.edges) > LIMITS.edge); } },
    { id: "small", run: (f) => answer("small", small(at(f))) },
    { id: "low-contrast", run: (f) => { const l = at(f); return answer("low-contrast", blends(l), busy(l) ? BUSY_TIP : TIPS["low-contrast"]); } },
    { id: "glare", run: (f) => { const l = at(f); return answer("glare", l.luma <= LIMITS.bright && l.glare > LIMITS.glare); } },
    { id: "dark", run: (f) => answer("dark", at(f).luma < LIMITS.dark) },
    { id: "bright", run: (f) => { const l = at(f); return answer("bright", l.luma > LIMITS.bright || l.clip > LIMITS.clip); } },
  ];
}
