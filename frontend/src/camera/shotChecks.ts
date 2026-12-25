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
  /** Mean brightness, 0–255. */
  luma: number;
  /** Share of pixels at 250 or more. */
  clip: number;
  /** Share of the item's pixels at 250 or more. */
  glare: number;
  /** Median colour distance (Lab) from the background over the core box (35–65%). */
  contrast: number;
  /** 90th percentile of the ring's distance from its own median colour: a cluttered background. */
  busy: number;
  /** Share of the frame that is item. */
  size: number;
  /** Item share of each edge strip: left, top, right, bottom. */
  edges: [number, number, number, number];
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
  let s = 0, sq = 0, k = 0;
  for (let r = Math.floor(h * 0.2); r < Math.ceil(h * 0.8); r++) {
    for (let c = Math.floor(w * 0.2); c < Math.ceil(w * 0.8); c++) {
      const v = at(r - 1, c) + at(r + 1, c) + at(r, c - 1) + at(r, c + 1) - 4 * Y[r * w + c];
      s += v; sq += v * v; k++;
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
  const core: number[] = [], ringE: number[] = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const p = r * w + c;
      if (r >= h * 0.35 && r < h * 0.65 && c >= w * 0.35 && c < w * 0.65) core.push(dE[p]);
      if (inRing(r, c)) ringE.push(dE[p]);
    }
  }
  const e = Math.max(1, Math.round(0.03 * Math.min(h, w)));
  const strip = (r0: number, r1: number, c0: number, c1: number) => {
    let hit = 0, all = 0;
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) { all++; if (dE[r * w + c] > 15) hit++; }
    return all ? hit / all : 0;
  };
  return {
    sharp: k ? sq / k - (s / k) ** 2 : 0,
    luma: lsum / n,
    clip: clip / n,
    glare: fg ? fgClip / fg : 0,
    contrast: median(core, 0, 256),
    busy: ringE.length ? pct(ringE, 0.9, 0, 256) : 0,
    size: fg / n,
    edges: [strip(0, h, 0, e), strip(0, e, 0, w), strip(0, h, w - e, w), strip(h - e, h, 0, w)],
  };
}

/**
 * Provisional, from Accuracy's first photo; to be replaced by the 12-photo numbers. Blur: under 100, or under
 * 20% of the sharpest seen in the last 2 s (what's in view changes the number a lot).
 */
export const LIMITS = {
  sharp: 100, sharpShare: 0.2, sharpWindowMs: 2000,
  dark: 40, bright: 220, clip: 0.25, glare: 0.04,
  contrast: 12, size: 0.12, edge: 0.15,
};

/**
 * Clearly there (at least 1% of the frame stands out) but under LIMITS.size of it: a framing tip, for how the
 * listing looks (Accuracy: a 2% item still cut out well). Under 1% the item wasn't found: no size or contrast tip.
 */
const small = (l: Look) => l.size >= 0.01 && l.size < LIMITS.size;
/** Blends in: found and big enough to judge, but the core is close to the background (Accuracy's reading). */
const blends = (l: Look) => l.size >= LIMITS.size && l.contrast < LIMITS.contrast;
const answer = (id: keyof typeof TIPS, bad: boolean): CheckAnswer => (bad ? { id, ok: false, tip: TIPS[id] } : { id, ok: true });

/** The checks, sharing one look a frame (the screen runs them on the same frame, one after another). */
export function shotChecks(now: () => number = () => performance.now()): ShotCheck[] {
  let last: { frame: Frame; look: Look } | undefined;
  const at = (f: Frame) => (last?.frame === f ? last.look : (last = { frame: f, look: look(f) }).look);
  let best: { sharp: number; at: number }[] = [];
  const blurry = (sharp: number) => {
    const t = now();
    best = best.filter((b) => t - b.at <= LIMITS.sharpWindowMs);
    best.push({ sharp, at: t });
    const top = Math.max(...best.map((b) => b.sharp));
    return sharp < LIMITS.sharp || sharp < top * LIMITS.sharpShare;
  };
  return [
    { id: "blur", run: (f) => answer("blur", blurry(at(f).sharp)) },
    { id: "cut-off", run: (f) => answer("cut-off", Math.max(...at(f).edges) > LIMITS.edge) },
    { id: "small", run: (f) => answer("small", small(at(f))) },
    { id: "low-contrast", run: (f) => answer("low-contrast", blends(at(f))) },
    { id: "glare", run: (f) => { const l = at(f); return answer("glare", l.luma <= LIMITS.bright && l.glare > LIMITS.glare); } },
    { id: "dark", run: (f) => answer("dark", at(f).luma < LIMITS.dark) },
    { id: "bright", run: (f) => { const l = at(f); return answer("bright", l.luma > LIMITS.bright || l.clip > LIMITS.clip); } },
  ];
}
