import type { Picture } from "../editor/render";

/** The stage's colour wash (Spotlight §2): up to two glows from the product's own colours, over a dark base. UI only, never exported. */
export interface Wash {
  /** "r g b" of each glow, the biggest first. Empty: the base only. */
  glows: [number, number, number][];
}

const SIDE = 32;
const BASE = "radial-gradient(120% 90% at 50% 40%, var(--color-wash-base), var(--color-paper))";

/** Saturation of an RGB colour, 0..1 (HSL's chroma over value is too eager on darks, so chroma alone). */
const chroma = ([r, g, b]: number[]) => (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

/**
 * The two dominant saturated hues of a cutout's opaque pixels (RGBA, any size; sample it down first).
 * k-means with k=3 from deterministic seeds; clusters under 0.18 chroma are grey and dropped.
 */
export function washFromPixels(data: Uint8ClampedArray): Wash {
  const points: number[][] = [];
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 200) points.push([data[i], data[i + 1], data[i + 2]]);
  if (points.length < 12) return { glows: [] };
  // Seeds: the most saturated point, then each next the farthest from those so far, so a grey body doesn't swallow
  // a small coloured part (deterministic, unlike k-means++)
  const dist = (p: number[], c: number[]) => (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
  const seeds = [points.reduce((a, b) => (chroma(b) > chroma(a) ? b : a))];
  while (seeds.length < 3) {
    const near = (p: number[]) => Math.min(...seeds.map((c) => dist(p, c)));
    seeds.push(points.reduce((a, b) => (near(b) > near(a) ? b : a)));
  }
  let centres = seeds.map((s) => [...s]);
  let members: number[][][] = [];
  for (let round = 0; round < 8; round++) {
    members = centres.map(() => []);
    for (const p of points) {
      let best = 0;
      let bestD = Infinity;
      centres.forEach((c, k) => {
        const d = dist(p, c);
        if (d < bestD) [best, bestD] = [k, d];
      });
      members[best].push(p);
    }
    centres = members.map((m, k) => (m.length ? [0, 1, 2].map((j) => m.reduce((s, p) => s + p[j], 0) / m.length) : centres[k]));
  }
  const glows = centres
    .map((c, k) => ({ c, n: members[k].length }))
    // A cluster needs some size too: a few stray pixels aren't the product's colour
    .filter(({ c, n }) => chroma(c) >= 0.18 && n >= points.length * 0.04)
    .sort((a, b) => b.n - a.n)
    .slice(0, 2)
    .map(({ c }) => c.map(Math.round) as [number, number, number]);
  return { glows };
}

/** The CSS background for a wash: glows left and right of the item at alpha .29, over the base. */
export function washBackground({ glows }: Wash): string {
  const [left, right = left] = glows;
  if (!left) return BASE;
  const glow = ([r, g, b]: number[], x: number) => `radial-gradient(45% 55% at ${x}% 45%, rgb(${r} ${g} ${b} / .29), transparent 70%)`;
  return `${glow(left, 22)}, ${glow(right, 78)}, ${BASE}`;
}

// Once per picture: the stage re-renders on every edit, the wash doesn't change with them
const cache = new WeakMap<object, Wash>();
const stored = (key: string) => {
  try {
    const raw = localStorage.getItem(`studio.wash.${key}`);
    return raw ? (JSON.parse(raw) as Wash) : undefined;
  } catch {
    return undefined;
  }
};

/** The wash of a photo's cutout, computed once and stored with the photo (`key`). */
export function washOf(picture: Picture, key?: string): Wash {
  const hit = cache.get(picture.image) ?? (key ? stored(key) : undefined);
  if (hit) {
    cache.set(picture.image, hit);
    return hit;
  }
  let wash: Wash = { glows: [] };
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIDE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(picture.image, 0, 0, SIDE, SIDE);
      wash = washFromPixels(ctx.getImageData(0, 0, SIDE, SIDE).data);
    }
  } catch {
    // A picture the canvas can't read: the base only
  }
  cache.set(picture.image, wash);
  if (key) {
    try {
      localStorage.setItem(`studio.wash.${key}`, JSON.stringify(wash));
    } catch {
      // Storage full: it's computed again next time
    }
  }
  return wash;
}
