import { expect, it } from "vitest";
import { pickTip, TIPS } from "./checks";
import { look, nextPace, sameView, shotChecks } from "./shotChecks";

/** Several full 320 px frames a test (the size the limits hold at): room for a slow CI machine. */
const HEAVY_MS = 30_000;

/** A drawn stand-in frame: a plain background with a textured box (the item) where asked. */
function frame(o: { bg?: number; item?: number; box?: [number, number, number, number]; texture?: number; glare?: number } = {}) {
  const w = 320, h = 240, data = new Uint8ClampedArray(w * h * 4);
  const [x0, y0, x1, y1] = o.box ?? [0.25, 0.2, 0.75, 0.8];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const inside = c >= x0 * w && c < x1 * w && r >= y0 * h && r < y1 * h;
    let v = inside ? (o.item ?? 40) + ((r + c) % 2 ? (o.texture ?? 40) : 0) : (o.bg ?? 200);
    if (inside && o.glare && r < y0 * h + (y1 - y0) * h * o.glare) v = 255;
    const i = (r * w + c) * 4;
    data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}
/** Out of focus: a 5-wide box blur, a few times over; separable and on one channel (the frames are grey), so cheap. */
function blurred(f: { data: Uint8ClampedArray; width: number; height: number }, times = 4) {
  const { width: w, height: h } = f;
  let g = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) g[p] = f.data[p * 4];
  const pass = (src: Float32Array, dx: number, dy: number) => {
    const o = new Float32Array(w * h);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      let s = 0, n = 0;
      for (let k = -2; k <= 2; k++) { const rr = r + k * dy, cc = c + k * dx; if (rr >= 0 && rr < h && cc >= 0 && cc < w) { s += src[rr * w + cc]; n++; } }
      o[r * w + c] = s / n;
    }
    return o;
  };
  for (let t = 0; t < times; t++) g = pass(pass(g, 1, 0), 0, 1);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) { data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = g[p]; data[p * 4 + 3] = 255; }
  return { data, width: w, height: h };
}
/** A big item only faintly different from its background (a grey thing on a grey table), with real texture. */
function blendsIn() {
  const w = 320, h = 240, data = new Uint8ClampedArray(w * h * 4); let seed = 3;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const inside = c >= 0.15 * w && c < 0.85 * w && r >= 0.15 * h && r < 0.85 * h;
    const v = inside ? 126 + rnd() * 14 : 120 + rnd() * 6;
    const i = (r * w + c) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}
const run = (f: ReturnType<typeof frame>) => { const checks = shotChecks(); return checks.map((c) => c.run(f)); };
const bad = (f: ReturnType<typeof frame>) => run(f).filter((a) => !a.ok).map((a) => a.id);

it("a sharp, well-lit item filling the box on a plain background: all right", () => {
  expect(bad(frame())).toEqual([]);
  expect(pickTip(run(frame())).ready).toBe(true);
}, HEAVY_MS);

it("each problem gives its own tip", () => {
  expect(bad(blurred(frame()))).toContain("blur");
  expect(bad(frame({ bg: 20, item: 5, texture: 10 }))).toContain("dark");
  expect(bad(frame({ bg: 250, item: 200, texture: 50 }))).toContain("bright");
  expect(bad(frame({ glare: 0.2 }))).toContain("glare");
  expect(bad(blendsIn())).toEqual(["low-contrast"]);
  // Barely found because it blends in: the contrast hint, never "small" (tester, 1583f0e)
  expect(bad(frame({ bg: 60, item: 55, texture: 0 }))).toContain("low-contrast");
  expect(bad(frame({ bg: 60, item: 55, texture: 0 }))).not.toContain("small");
  expect(bad(frame({ box: [0.4, 0.4, 0.6, 0.6] }))).toEqual(["small"]);
  expect(bad(frame({ box: [0.3, 0.2, 1, 0.8] }))).toContain("cut-off");
  expect(pickTip(run(frame({ box: [0.4, 0.4, 0.6, 0.6] }))).tip).toBe(TIPS.small);
}, HEAVY_MS);

it("blur also counts against the sharpest of the last 2 s, since what's in view changes the number", () => {
  let t = 0;
  const checks = shotChecks(() => t);
  const sharp = real();
  expect(checks[0].run(sharp).ok).toBe(true);
  // Softer, but not blurry on its own: still blurry next to what this camera just showed
  const soft = blurred(real(), 1);
  t = 500;
  const softAnswer = checks[0].run(soft);
  t = 3000; // the sharp one has left the window
  const later = checks[0].run(soft);
  expect({ soft: softAnswer.ok, later: later.ok }).toEqual({ soft: false, later: true });
}, HEAVY_MS);

it("pointing the phone at something plainer isn't blur, but the same view going soft is", () => {
  let t = 0;
  const blur = shotChecks(() => t).find((c) => c.id === "blur")!;
  // Random texture on one side, then a plainer item on the other, both sharp
  const scene = (x0: number, x1: number, dark: number, texture: number) => {
    const f = frame({ box: [x0, 0.1, x1, 0.9], item: dark, texture: 0 });
    let seed = 7;
    for (let p = 0; p < f.width * f.height; p++) {
      const c = p % f.width, r = (p - c) / f.width;
      if (c < x0 * f.width || c >= x1 * f.width || r < 24 || r >= 216) continue;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      f.data.fill(dark + (seed / 0x7fffffff) * texture, p * 4, p * 4 + 3);
    }
    return f;
  };
  const busy = scene(0.05, 0.6, 20, 200), plain = scene(0.4, 0.9, 60, 60);
  expect(look(plain).sharp).toBeLessThan(look(busy).sharp * 0.2);
  expect(blur.run(busy).ok).toBe(true);
  t = 500;
  expect(blur.run(plain).ok).toBe(true);
  t = 600;
  expect(blur.run(blurred(plain, 1)).ok).toBe(false);
}, HEAVY_MS);

it("a slow phone checks 5 times a second, and goes back to 10 once it's quick again", () => {
  const pace = { avg: 0, every: 100 };
  expect(nextPace(pace, 3)).toBe(100);
  for (let i = 0; i < 10; i++) pace.every = nextPace(pace, 14);
  expect(pace.every).toBe(200);
  pace.every = nextPace(pace, 6); // in between: stays
  expect(pace.every).toBe(200);
  for (let i = 0; i < 10; i++) pace.every = nextPace(pace, 2);
  expect(pace.every).toBe(100);
}, HEAVY_MS);

/** A smear along x: each row averaged over `len` pixels (motion blur, side to side). */
function smeared(f: ReturnType<typeof frame>, len = 25) {
  const { width: w, height: h, data } = f; const o = new Uint8ClampedArray(data.length);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) for (let k = 0; k < 4; k++) {
    let s = 0, n = 0;
    for (let d = -(len >> 1); d <= len >> 1; d++) { const cc = Math.min(w - 1, Math.max(0, c + d)); s += data[(r * w + cc) * 4 + k]; n++; }
    o[(r * w + c) * 4 + k] = s / n;
  }
  return { data: o, width: w, height: h };
}
/** A textured item (random, like a real one) on a plain background. */
function real(o: { bg?: number; light?: number; clutter?: boolean } = {}) {
  const w = 320, h = 240, data = new Uint8ClampedArray(w * h * 4); let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const inside = c >= 0.3 * w && c < 0.7 * w && r >= 0.25 * h && r < 0.75 * h;
    let v = inside ? 40 + rnd() * 120 : o.bg ?? 205;
    // A cluttered room: shelves and things all around the edges, not joined to the item
    if (o.clutter && !inside && (r < 0.15 * h || r > 0.85 * h || c < 0.12 * w || c > 0.88 * w)) v = ((r >> 3) + (c >> 3)) % 2 ? 30 + rnd() * 60 : 150 + rnd() * 90;
    v *= o.light ?? 1;
    const i = (r * w + c) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

it("a side-to-side smear is blur, though edges along it stay sharp (tester HIGH 1)", () => {
  expect(bad(real())).toEqual([]);
  expect(bad(smeared(real()))).toContain("blur");
  expect(pickTip(run(smeared(real())))).toMatchObject({ loud: true, ready: false });
}, HEAVY_MS);

it("a sharp photo in a cluttered room reaches Ready: the clutter isn't the item (tester HIGH 2)", () => {
  const room = real({ clutter: true });
  expect(bad(room)).not.toContain("cut-off");
  expect(pickTip(run(room)).ready).toBe(true);
}, HEAVY_MS);

it("a dark photo gets the light hint, not blur (tester HIGH 3)", () => {
  const dark = real({ light: 0.15 });
  expect(bad(dark)).toContain("dark");
  expect(bad(dark)).not.toContain("blur");
  expect(pickTip(run(dark)).ready).toBe(true);
}, HEAVY_MS);

it("blown-out light is the light hint, never Move closer (tester MEDIUM)", () => {
  const out = frame({ bg: 252, item: 235, texture: 18 });
  expect(bad(out)).toContain("bright");
  expect(bad(out)).not.toContain("small");
}, HEAVY_MS);

it("quiet hints only when they help (supervisor, after the held-out run)", () => {
  // Dim but usable light: the light hint wins over the background one
  const dim = real({ light: 0.27 }); // luma about 53, like the tester's dim stills
  expect(pickTip(run(dim)).tip).toBe(TIPS.dark);
  // A small, well-lit item on a clipped white backdrop: Move closer, not Softer light
  const white = frame({ bg: 255, item: 90, texture: 60, box: [0.42, 0.42, 0.58, 0.58] });
  expect(bad(white)).not.toContain("bright");
  expect(pickTip(run(white)).tip).toBe(TIPS.small);
}, HEAVY_MS);

/** A thin dark cable looping over a plain table: a grid of 2 px strands joined into one item. */
function cable() {
  const w = 320, h = 240, data = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const inBox = c >= 0.25 * w && c < 0.75 * w && r >= 0.25 * h && r < 0.75 * h;
    const strand = inBox && ((r % 16) < 2 || (c % 20) < 2);
    const v = strand ? 25 : 200;
    const i = (r * w + c) * 4; data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

/** A mild softening: one 3x3 box (about sigma 0.8 at 320 px). */
function soft3(f: { data: Uint8ClampedArray; width: number; height: number }) {
  const { width: w, height: h } = f, data = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    let s = 0, n = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < h && cc >= 0 && cc < w) { s += f.data[(rr * w + cc) * 4]; n++; }
    }
    const i = (r * w + c) * 4; data[i] = data[i + 1] = data[i + 2] = s / n; data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

it("thin items lose detail sooner: a mild blur on a cable is blur, a sharp cable isn't (Accuracy)", () => {
  expect(look(cable()).thin).toBeGreaterThan(0.1);
  expect(bad(cable())).not.toContain("blur");
  // Softened into the band only thin items answer to (blurry for a cable, fine for a solid item), on a fresh
  // camera so the 2 s rule can't be what says it
  const soft = soft3(soft3(soft3(cable())));
  const l = look(soft);
  expect(l.thin).toBeGreaterThan(0.1);
  expect(l.norm).toBeGreaterThan(0.025);
  expect(l.norm).toBeLessThan(0.2);
  expect(shotChecks(() => 0)[0].run(soft).ok).toBe(false);
  // A solid item at a similar sharpness: not thin, so the general limits, and fine
  const solid = soft3(real());
  expect(look(solid).thin).toBeLessThan(0.1);
  expect(look(solid).norm).toBeGreaterThan(0.025);
  expect(look(solid).norm).toBeLessThan(0.2);
  expect(shotChecks(() => 0)[0].run(solid).ok).toBe(true);
}, HEAVY_MS);

/** The hand's part of a shake: the whole view a little to the side and down, a little darker. */
function nudged(f: ReturnType<typeof frame>, dx: number, dy: number, light = 1) {
  const { width: w, height: h, data } = f, o = new Uint8ClampedArray(data.length);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = (r * w + c) * 4, j = (Math.min(h - 1, r + dy) * w + Math.min(w - 1, c + dx)) * 4;
    for (let k = 0; k < 3; k++) o[i + k] = data[j + k] * light;
    o[i + 3] = 255;
  }
  return { data: o, width: w, height: h };
}

it("a real shake moves the view a little and still counts as blur, in changed light too", () => {
  const shaken = smeared(nudged(real(), 16, 8, 0.85), 5);
  // Fine on its own: only the comparison with the sharp frame says it
  expect(shotChecks(() => 0)[0].run(shaken).ok).toBe(true);
  let t = 0;
  const blur = shotChecks(() => t)[0];
  expect(blur.run(real()).ok).toBe(true);
  t = 500;
  expect(blur.run(shaken).ok).toBe(false);
}, HEAVY_MS);

it("a cable seen a moment ago doesn't make a solid item elsewhere answer to the thin-item limits", () => {
  let t = 0;
  const blur = shotChecks(() => t)[0], solid = nudged(soft3(real()), 70, 50);
  expect(sameView(look(cable()).grid, look(solid).grid)).toBe(false);
  expect(blur.run(cable()).ok).toBe(true);
  t = 500;
  expect(blur.run(solid).ok).toBe(true);
}, HEAVY_MS);

it("the same view: blind to exposure; a plain view never counts as the same", () => {
  const grid = (f: (i: number) => number) => Float32Array.from({ length: 64 }, (_, i) => f(i));
  const scene = grid((i) => (i % 8) * 20 + 40);
  expect(sameView(scene, grid((i) => scene[i] * 0.6 + 10))).toBe(true);
  expect(sameView(scene, grid((i) => 240 - scene[i]))).toBe(false);
  const white = grid((i) => 236 + (i % 2));
  expect(sameView(white, white)).toBe(false);
  expect(sameView(white, grid((i) => 234 + ((i >> 1) % 2)))).toBe(false);
  expect(sameView(white, grid(() => 120))).toBe(false);
  expect(sameView(white, scene)).toBe(false);
});

it("a grainy wall, then a smoother backdrop: not blur, only the single-frame limits count", () => {
  const wall = (grain: number) => {
    const f = frame({ item: 200, texture: 0 }); let seed = 7;
    for (let p = 0; p < f.width * f.height; p++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      f.data.fill(200 + (seed / 0x7fffffff - 0.5) * grain, p * 4, p * 4 + 3);
    }
    return f;
  };
  const grainy = wall(60), smooth = wall(16);
  expect(look(smooth).sharp).toBeLessThan(look(grainy).sharp * 0.2);
  let t = 0;
  const blur = shotChecks(() => t)[0];
  expect(blur.run(grainy).ok).toBe(true);
  t = 500;
  expect(blur.run(smooth).ok).toBe(true);
  // The single-frame limits still hold: a smeared wall is blur by itself. A bare wall softly out of focus isn't caught
  t = 1000;
  expect(blur.run(smeared(grainy)).ok).toBe(false);
}, HEAVY_MS);

it("from a lit scene onto a bare wall with darker corners: not blur, though the layouts correlate", () => {
  const scene = real({ bg: 60 });
  // A wall a little brighter in the middle, with faint grain
  const wall = frame({ item: 0, texture: 0 }); let seed = 7;
  for (let p = 0; p < wall.width * wall.height; p++) {
    const c = p % wall.width, r = (p - c) / wall.width;
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const middle = Math.exp(-(((c - 160) / 70) ** 2 + ((r - 120) / 60) ** 2));
    wall.data.fill(190 + 9 * middle + (seed / 0x7fffffff) * 14, p * 4, p * 4 + 3);
  }
  const a = [...look(scene).grid], b = [...look(wall).grid];
  const mean = (g: number[]) => g.reduce((x, y) => x + y, 0) / g.length;
  const co = (g: number[], h: number[]) => mean(g.map((v, i) => (v - mean(g)) * (h[i] - mean(h))));
  expect(Math.sqrt(co(b, b))).toBeLessThan(4); // plain
  expect(co(a, b) / Math.sqrt(co(a, a) * co(b, b))).toBeGreaterThan(0.5); // and yet alike
  expect(look(wall).sharp).toBeLessThan(look(scene).sharp * 0.2);
  expect(sameView(look(scene).grid, look(wall).grid)).toBe(false);
  let t = 0;
  const blur = shotChecks(() => t)[0];
  expect(blur.run(scene).ok).toBe(true);
  t = 500;
  expect(blur.run(wall).ok).toBe(true);
}, HEAVY_MS);

it("a clearly sharp frame says so (crisp), so a gyroscope's shake alone can't hold it back", () => {
  expect(shotChecks(() => 0)[0].run(real())).toMatchObject({ ok: true, crisp: true });
  // Softer but not blurry (between one and two mild passes): not crisp, so a shake would count
  const one = soft3(real()), two = soft3(one);
  const soft = { ...one, data: one.data.map((v, i) => (v + two.data[i]) / 2) };
  const l = look(soft);
  expect(l.norm).toBeGreaterThan(0.025);
  expect(l.norm).toBeLessThan(0.05);
  const a = shotChecks(() => 0)[0].run(soft);
  expect(a.ok).toBe(true);
  expect(a.crisp).toBe(false);
}, HEAVY_MS);
