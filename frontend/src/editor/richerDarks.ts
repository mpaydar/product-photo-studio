/**
 * "Richer darks": more contrast and a lower black point on the item only, never the background.
 * Integer math throughout, so the server's render matches the browser's pixel for pixel
 * (the same table, the same 5×5 sum, the same rounding). See richerDarks.vectors.json.
 */

/** The tone curve, 0–255 in and out: black point down by 0.05, then contrast ×1.1 around the middle. */
export const RICHER_TABLE: Uint8Array = Uint8Array.from({ length: 256 }, (_, value) => {
  const lowered = Math.max(0, (value / 255 - 0.05) / 0.95);
  const v = (lowered - 0.5) * 1.1 + 0.5;
  return Math.floor(Math.max(0, Math.min(1, v)) * 255 + 0.5);
});

/** A pixel is the item's when its alpha is at least this; the edge is feathered over 2 px each side. */
export const ITEM_ALPHA = 128;
const SPAN = 2;
const WINDOW = (2 * SPAN + 1) ** 2;

/**
 * Applies the curve in place to RGBA pixels (not premultiplied). Each pixel's weight is how many of the
 * 5×5 pixels around it are the item's (0–25; outside the image counts as not): out = (c·(25−s) + T[c]·s + 12) div 25.
 * Alpha is unchanged.
 */
export function applyRicherDarks(data: Uint8ClampedArray | Uint8Array, width: number, height: number) {
  // Rows first, then columns: s(x, y) = Σ item(x+i, y+j), |i|,|j| ≤ 2
  const rows = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let n = 0;
      for (let i = Math.max(0, x - SPAN); i <= Math.min(width - 1, x + SPAN); i++) if (data[(y * width + i) * 4 + 3] >= ITEM_ALPHA) n++;
      rows[y * width + x] = n;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let s = 0;
      for (let j = Math.max(0, y - SPAN); j <= Math.min(height - 1, y + SPAN); j++) s += rows[j * width + x];
      if (s === 0) continue;
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = data[p + c];
        data[p + c] = Math.floor((v * (WINDOW - s) + RICHER_TABLE[v] * s + 12) / WINDOW);
      }
    }
  }
}

/** Accuracy's rule B, "lifted blacks", in whole numbers: Rec. 709 luma ×10000 on 0–255 values. */
const FULL = 10000 * 255;
const MEDIAN_BELOW = 0.3 * FULL;
const P5_ABOVE = 0.09 * FULL;
const SPREAD_BELOW = 0.65 * FULL;
/** Solid item pixels only, and enough of them to judge. */
const SOLID_ALPHA = 250;
const ENOUGH = 1000;

export interface DarkStats {
  median: number;
  p5: number;
  p95: number;
  count: number;
}

/** Luma 0–1 percentiles of the solid item pixels: p(q) = sorted[floor(q·(n−1))]. */
export function darkStats(data: Uint8ClampedArray | Uint8Array): DarkStats {
  const lumas: number[] = [];
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] >= SOLID_ALPHA) lumas.push(2126 * data[p] + 7152 * data[p + 1] + 722 * data[p + 2]);
  }
  const sorted = Float64Array.from(lumas).sort();
  const at = (q: number) => (sorted.length ? sorted[Math.floor(q * (sorted.length - 1))] / FULL : 0);
  return { median: at(0.5), p5: at(0.05), p95: at(0.95), count: sorted.length };
}

/** Rule B: median < 0.30, p5 > 0.09 and p95 − p5 < 0.65, on at least 1000 solid item pixels. */
export function liftedBlacks(data: Uint8ClampedArray | Uint8Array): boolean {
  const lumas: number[] = [];
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] >= SOLID_ALPHA) lumas.push(2126 * data[p] + 7152 * data[p + 1] + 722 * data[p + 2]);
  }
  if (lumas.length < ENOUGH) return false;
  const sorted = Float64Array.from(lumas).sort();
  const at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))];
  const p5 = at(0.05);
  return at(0.5) < MEDIAN_BELOW && p5 > P5_ABOVE && at(0.95) - p5 < SPREAD_BELOW;
}
