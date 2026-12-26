import { FILL, type Box } from "./box";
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
  /** Sharpness for the contrast there: sharp / (the centre box's brightness variance + 25), blind to light. */
  norm: number;
  /**
   * How even the sharpness is across directions: the second difference Y[p−o] + Y[p+o] − 2Y[p] at 8 offsets in
   * two rings, (0,1) (1,0) (1,1) (1,−1) and (1,2) (2,1) (1,−2) (2,−1); within each ring weakest over strongest, and
   * the lower ring's. A smear in any direction (diagonal too) keeps edges along it and loses them across.
   */
  dir: number;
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
  /** The blob's mean distance from the background in each edge strip: shadows and table edges read low. */
  edgeE: [number, number, number, number];
  /** As edges and edgeE, along the camera's box: a strip on each of its lines. None without a box. */
  box?: { edges: Look["edges"]; edgeE: Look["edgeE"] };
  /** How large the box is, against the normal one: "Move closer" goes by it. */
  room: number;
  /** The blob's mean colour distance from the background: how clearly it stands out. */
  distinct: number;
  /** How solid the blob is: its share of its own bounding box (scattered specks are low). */
  solid: number;
  /** How thin: the blob's edge pixels (a 4-neighbour outside it) over all its pixels. Solid items 0.02–0.09, cables 0.2–0.5. */
  thin: number;
  /** What's in view, coarsely: mean brightness on an 8 x 8 grid. Blur hardly changes it; pointing elsewhere does. */
  grid: Float32Array;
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
/** Mean brightness on an 8 x 8 grid. */
function coarse(Y: Float32Array, w: number, h: number): Float32Array {
  const sum = new Float32Array(64), count = new Float32Array(64);
  for (let r = 0; r < h; r++) {
    const row = Math.floor((r * 8) / h) * 8;
    for (let c = 0; c < w; c++) { const g = row + Math.floor((c * 8) / w); sum[g] += Y[r * w + c]; count[g]++; }
  }
  return sum.map((v, i) => (count[i] ? v / count[i] : 0));
}
/**
 * Whether two frames show the same view: how well their grids correlate (mean taken off, divided by the spread, so a
 * change of exposure doesn't matter). A plain view (a bare wall, a backdrop) never counts as the same as anything: what
 * pattern it has is mostly darker corners, which also fit a lit product scene or another wall, and moving onto it would
 * read as blur. Only the single-frame limits apply there; real white-on-white product photos aren't this plain.
 * Moving the item by hand resets the comparison, so a soft frame right after is judged by the absolute limits only (intended).
 */
export function sameView(a: Float32Array, b: Float32Array): boolean {
  const stats = (g: Float32Array) => { const m = g.reduce((x, y) => x + y, 0) / g.length; return { m, sd: Math.sqrt(g.reduce((x, y) => x + (y - m) ** 2, 0) / g.length) }; };
  const p = stats(a), q = stats(b);
  if (p.sd < LIMITS.plainSpread || q.sd < LIMITS.plainSpread) return false;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - p.m) * (b[i] - q.m);
  return sum / a.length / (p.sd * q.sd) >= LIMITS.sameView;
}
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

/** `box`: where the item is, when the seller set that; the normal one reads just as none does. */
export function look(f: Frame, box?: Box): Look {
  // The middle that's read: 20-80% and 35-65% of the picture for the normal box, the same share of any other
  const mid = (at: number, side: number, half: number): [number, number] => {
    const m = at + side / 2, d = (half * side) / FILL;
    return [Number(Math.max(0, m - d).toFixed(6)), Number(Math.min(1, m + d).toFixed(6))];
  };
  const [sx0, sx1] = box ? mid(box.x, box.w, 0.3) : [0.2, 0.8], [sy0, sy1] = box ? mid(box.y, box.h, 0.3) : [0.2, 0.8];
  const [cx0, cx1] = box ? mid(box.x, box.w, 0.15) : [0.35, 0.65], [cy0, cy1] = box ? mid(box.y, box.h, 0.15) : [0.35, 0.65];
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
  const OFFS = [[0, 1], [1, 0], [1, 1], [1, -1], [1, 2], [2, 1], [1, -2], [2, -1]];
  const ds = new Float64Array(8), dq = new Float64Array(8);
  let s = 0, sq = 0, k = 0, ys = 0, yq = 0;
  const r0 = Math.floor(h * sy0), r1 = Math.ceil(h * sy1), c0 = Math.floor(w * sx0), c1 = Math.ceil(w * sx1);
  if (r0 >= 2 && c0 >= 2 && h - r1 >= 2 && w - c1 >= 2) {
    // The box never comes within 2 px of the frame's edge at the checks' size: no clamping
    const off = OFFS.map(([dr, dc]) => dr * w + dc);
    for (let r = r0; r < r1; r++) {
      for (let p = r * w + c0; p < r * w + c1; p++) {
        const y = Y[p], v = Y[p - w] + Y[p + w] + Y[p - 1] + Y[p + 1] - 4 * y;
        s += v; sq += v * v; ys += y; yq += y * y; k++;
        for (let o = 0; o < 8; o++) {
          const d2 = Y[p - off[o]] + Y[p + off[o]] - 2 * y;
          ds[o] += d2; dq[o] += d2 * d2;
        }
      }
    }
  } else {
    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const y = Y[r * w + c];
        const v = at(r - 1, c) + at(r + 1, c) + at(r, c - 1) + at(r, c + 1) - 4 * y;
        s += v; sq += v * v; ys += y; yq += y * y; k++;
        for (let o = 0; o < 8; o++) {
          const [dr, dc] = OFFS[o];
          const d2 = at(r - dr, c - dc) + at(r + dr, c + dc) - 2 * y;
          ds[o] += d2; dq[o] += d2 * d2;
        }
      }
    }
  }
  const vars = Array.from(ds, (x, o) => (k ? dq[o] / k - (x / k) ** 2 : 0));
  const even = (a: number[]) => { const hi = Math.max(...a); return hi > 0 ? Math.min(...a) / hi : 1; };
  const sharp = k ? sq / k - (s / k) ** 2 : 0;
  const yVar = k ? yq / k - (ys / k) ** 2 : 0;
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
  const q0 = Math.floor(h * cy0), q1 = Math.ceil(h * cy1), p0 = Math.floor(w * cx0), p1 = Math.ceil(w * cx1);
  for (let r = q0; r < q1; r++) for (let c = p0; c < p1; c++) core.push(dE[r * w + c]);
  // The item: the fg pixels joined (4-neighbours) to those in the core box. Clutter at the edges of a room
  // differs from the ring's median too, but isn't joined to the item, so it isn't the item
  const blob = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0, blobN = 0, blobClip = 0, blobE = 0, blobEdge = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let r = q0; r < q1; r++) {
    for (let c = p0; c < p1; c++) {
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
    // Every neighbour that could join has just joined, so one still outside stays outside: an edge pixel
    if ((c > 0 && !blob[p - 1]) || (c < w - 1 && !blob[p + 1]) || (r > 0 && !blob[p - w]) || (r < h - 1 && !blob[p + w])) blobEdge++;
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
  const strip = (r0: number, r1: number, c0: number, c1: number): [number, number] => {
    let hit = 0, all = 0, sum = 0;
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) { all++; const p = r * w + c; if (blob[p]) { hit++; sum += dE[p]; } }
    return [all ? hit / all : 0, hit ? sum / hit : 0];
  };
  const strips = [strip(0, h, 0, e), strip(0, e, 0, w), strip(0, h, w - e, w), strip(h - e, h, 0, w)];
  const onBox = () => {
    if (!box) return undefined;
    const l = Math.round(box.x * w), t = Math.round(box.y * h), r = Math.round((box.x + box.w) * w), b = Math.round((box.y + box.h) * h);
    // Just inside each line, so an item that only touches it counts too
    const lines = [strip(t, b, l, l + e), strip(t, t + e, l, r), strip(t, b, r - e, r), strip(b - e, b, l, r)];
    return { edges: lines.map((x) => x[0]) as Look["edges"], edgeE: lines.map((x) => x[1]) as Look["edgeE"] };
  };
  return {
    sharp,
    norm: sharp / (yVar + 25),
    dir: Math.min(even(vars.slice(0, 4)), even(vars.slice(4))),
    luma: lsum / n,
    clip: clip / n,
    glare: blobN ? blobClip / blobN : fg ? fgClip / fg : 0,
    contrast: median(core, 0, 256),
    busy: sides[2],
    size: blobN / n,
    edges: strips.map((x) => x[0]) as Look["edges"],
    edgeE: strips.map((x) => x[1]) as Look["edgeE"],
    box: onBox(),
    room: box ? (box.w * box.h) / (FILL * FILL) : 1,
    distinct: blobN ? blobE / blobN : 0,
    solid: blobN ? blobN / ((x1 - x0 + 1) * (y1 - y0 + 1)) : 0,
    thin: blobN ? blobEdge / blobN : 0,
    grid: coarse(Y, w, h),
  };
}

/**
 * Accuracy's v3 (camq/v2/PROPOSAL.md, on camera-2 7056276): checked on 835 frames (19 graded public stand-ins
 * under 33 faults, 20 busy home rooms, the tester's 15 stills): false loud tips 25 of 508 (was 120), blur caught
 * 157 of 174, busy rooms with a loud tip 0 of 40, the tester's stills 15 of 15.
 * - Thin items (cables, earbuds: edge pixels 10%+ of a clear item of 1%+, not in a busy room, where clutter reads thin, read from the sharpest frame of the last 2 s,
 *   since blur thickens it) lose detail sooner: blur at norm under 0.2 or dir under 0.12. Accuracy, on de80c30:
 *   mild blurs on thin items caught 11 of 14 (was 1); a sharp drawn cable stays clear.
 * - Blur, only at luma 50+: norm under 0.025 (v4: the held-out 10 px and 30° smears read 0.022), or dir under 0.05, or under 20% of the sharpest in the last 2 s
 *   of the same view (sameView; Habibi: from one sharp scene to another, 269 of 2,256 moves read as blur, now 8;
 *   Accuracy, on fresh frames: 139 of 1,482, now 7; at 0.6 it lost nine real shakes that also moved the view 8%).
 * - Cut-off: a side whose 3% strip is over 15% item AND whose item pixels there stand out (mean distance 35+;
 *   shadows and table edges joined to the item read 20–29, real cut-offs 39–60). Not judged when busy.
 * - Busy: the third busiest side of the ring over 20 (plain stand-ins 0–18, rooms over 20).
 * - Bright: the item blown out (5%+) in a clipped frame (25%+), or luma over 230 with no clear, unclipped item:
 *   a white backdrop behind a well-lit item is what a seller wants, and a small one there gets "Move closer".
 * - Small: 0.3% to 12% of the frame, distinct 30+, solid 0.3+ (cables and handles are 0.2–0.5 solid).
 * - Dim: luma under 58, a quiet light hint ahead of the background one (the tester's dim stills read 49–55).
 * - Blends in (supervisor, after the held-out run: it showed on 15 of 26 stills): only a really faint item, its
 *   mean distance under 28 (the dark-grey table 26, dark on dark 23; headphones on wood 61), or none found in a
 *   flat centre (under 8). Clutter alone no longer says it: busy only stops the size and cut-off judgements.
 */
export const LIMITS = {
  norm: 0.025, dir: 0.05, sharpShare: 0.2, sharpWindowMs: 2000, sameView: 0.5, plainSpread: 4, sharpLight: 50,
  dark: 40, dim: 58, bright: 230, clip: 0.25, glare: 0.04, glareBright: 0.05,
  thin: 0.1, thinSize: 0.01, thinNorm: 0.2, thinDir: 0.12,
  contrast: 12, faint: 28, faintGone: 8, found: 0.003, size: 0.12, edge: 0.15, edgeE: 35, busy: 20, distinct: 30, solid: 0.3,
};

const busy = (l: Look) => l.busy > LIMITS.busy;
/** A clearly found item, not blown out itself: its own exposure is what matters, not a white backdrop's. */
const clearItem = (l: Look) => l.size >= LIMITS.found && l.distinct >= LIMITS.distinct && l.glare <= LIMITS.glareBright;
const blownOut = (l: Look) => (l.clip > LIMITS.clip && l.glare > LIMITS.glareBright) || (l.luma > LIMITS.bright && !clearItem(l));
/** Small: a clearly distinct, solid item joined to the centre, but under LIMITS.size of the frame. A quiet framing tip. */
const small = (l: Look) => !busy(l) && !blownOut(l) && l.size >= LIMITS.found && l.size < LIMITS.size * l.room && l.distinct >= LIMITS.distinct && l.solid >= LIMITS.solid;
/** Blends in: a busy ring, or (in enough light) the core close to the background or the item only faintly different. */
const blends = (l: Look) => !blownOut(l) && (l.size >= LIMITS.found ? l.distinct < LIMITS.faint : l.contrast < LIMITS.faintGone);
/** Cut off: the item itself (standing out, not a shadow or a table edge) running into an edge. */
const reaches = (s: Pick<Look, "edges" | "edgeE">) => s.edges.some((share, i) => share > LIMITS.edge && s.edgeE[i] >= LIMITS.edgeE);
const cutOff = (l: Look) => !busy(l) && reaches(l);
/** On the box's lines, by the same limits: a quiet hint, the item stays whole. */
const onBoxLine = (l: Look) => !busy(l) && !!l.box && reaches(l.box);
/** Clearly sharp: twice the blur limits or more, in enough light to tell (the gyroscope's shake is ignored then). */
const crisp = (l: Look) => l.luma >= LIMITS.sharpLight && l.norm >= 2 * LIMITS.norm && l.dir >= 2 * LIMITS.dir;
const answer = (id: keyof typeof TIPS, bad: boolean, tip: string = TIPS[id]): CheckAnswer => (bad ? { id, ok: false, tip } : { id, ok: true });

/**
 * The checks, sharing one look a frame (the screen runs them on the same frame, one after another). `box`: the camera's
 * box now, none for the whole photo. `onLine`: with the check for an item on its line (BOX_HINT).
 */
export function shotChecks(now: () => number = () => performance.now(), box?: () => Box | undefined, onLine = false): ShotCheck[] {
  let last: { frame: Frame; look: Look } | undefined;
  const at = (f: Frame) => (last?.frame === f ? last.look : (last = { frame: f, look: look(f, where()) }).look);
  // Another box is another part of the picture: its sharpness isn't compared with the last one's
  let was: Box | undefined;
  const where = () => {
    const now = box?.();
    if (now !== was) best = [];
    return (was = now);
  };
  let best: { sharp: number; thin: number; grid: Float32Array; at: number }[] = [];
  const blurry = (l: Look) => {
    // Too dark to tell: the light hint says what to do
    if (l.luma < LIMITS.sharpLight) return false;
    const t = now();
    best = best.filter((b) => t - b.at <= LIMITS.sharpWindowMs);
    // A clear, thin item counts; blur thickens it, so how thin it is comes from the sharpest frame in the window
    const current = { sharp: l.sharp, thin: !busy(l) && l.size >= LIMITS.thinSize && l.distinct >= LIMITS.distinct ? l.thin : 0, grid: l.grid, at: t };
    best.push(current);
    // Only against frames of the same view: a plain item after a busy room isn't blur. This frame always counts
    const top = best.filter((b) => sameView(b.grid, l.grid)).reduce((a, b) => (b.sharp > a.sharp ? b : a), current);
    if (top.thin >= LIMITS.thin && (l.norm < LIMITS.thinNorm || l.dir < LIMITS.thinDir)) return true;
    return l.norm < LIMITS.norm || l.dir < LIMITS.dir || l.sharp < top.sharp * LIMITS.sharpShare;
  };
  return [
    { id: "blur", run: (f) => { const l = at(f), bad = blurry(l); return bad ? answer("blur", true) : { id: "blur", ok: true, crisp: crisp(l) }; } },
    // The item reaching an edge, not any pixel unlike the ring; a busy room can't be judged
    { id: "cut-off", run: (f) => answer("cut-off", cutOff(at(f))) },
    ...(onLine ? [{ id: "box" as const, run: (f: Frame) => answer("box", onBoxLine(at(f))) }] : []),
    { id: "small", run: (f) => answer("small", small(at(f))) },
    { id: "low-contrast", run: (f) => answer("low-contrast", blends(at(f))) },
    { id: "glare", run: (f) => { const l = at(f); return answer("glare", l.luma <= LIMITS.bright && l.glare > LIMITS.glare); } },
    { id: "dark", run: (f) => answer("dark", at(f).luma < LIMITS.dim) },
    { id: "bright", run: (f) => answer("bright", blownOut(at(f))) },
  ];
}
