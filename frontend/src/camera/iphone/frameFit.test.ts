import { expect, it } from "vitest";
import { frameFit } from "./frameFit";

/** A drawn table with a few things on it, seen `scale` times larger and moved by dx, dy (shares of the picture). */
function scene({ dx = 0, dy = 0, scale = 1, light = 0, plain = false, w = 240, h = 320 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  const at = (c: number, r: number) => {
    const x = (c / w - 0.5 - dx) / scale + 0.5, y = (r / h - 0.5 - dy) / scale + 0.5;
    if (Math.hypot(x - 0.75, (y - 0.25) * 1.33) < 0.08) return 100;
    return x > 0.3 && x < 0.65 && y > 0.35 && y < 0.7 ? 60 + 30 * Math.sin(x * 60) : 180 + 20 * Math.sin(x * 9) * Math.cos(y * 7);
  };
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    // Each pixel the mean of 16 points, as a camera's small copy has it: hard steps would hide less than a pixel
    let v = 0;
    for (let k = 0; k < 16; k++) v += at(c + ((k % 4) + 0.5) / 4, r + (Math.floor(k / 4) + 0.5) / 4) / 16;
    const i = (r * w + c) * 4;
    data[i] = data[i + 1] = data[i + 2] = plain ? 128 : v + light;
    data[i + 3] = 255;
  }
  return { data, width: w, height: h };
}

it("the same picture is in the same place, also in other light", () => {
  const fit = frameFit(scene(), scene({ light: 25 }))!;
  expect(Math.abs(fit.dx)).toBeLessThan(0.002);
  expect(Math.abs(fit.dy)).toBeLessThan(0.002);
  expect(fit.scale).toBeCloseTo(1, 2);
  expect(fit.match).toBeGreaterThan(0.98);
});

it.each([{ dx: 0.02, dy: -0.015, scale: 1 }, { dx: 0, dy: 0, scale: 1.04 }, { dx: -0.01, dy: 0.02, scale: 0.96 }])("finds a photo that shows a little more or less: %o", (is) => {
  const fit = frameFit(scene(), scene(is))!;
  // Well inside the 1% that counts
  expect(Math.abs(fit.dx - is.dx)).toBeLessThan(0.003);
  expect(Math.abs(fit.dy - is.dy)).toBeLessThan(0.003);
  expect(Math.abs(fit.scale - is.scale)).toBeLessThan(0.004);
});

it("says nothing for a picture with nothing in it, or one that was turned", () => {
  expect(frameFit(scene({ plain: true }), scene({ plain: true }))).toBeUndefined();
  expect(frameFit(scene({ w: 320, h: 240 }), scene())).toBeUndefined();
});
