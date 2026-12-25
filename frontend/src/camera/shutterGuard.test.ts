import { afterEach, expect, it, vi } from "vitest";
import { COOL_MS, ShutterGuard, swallowTaps, SWALLOW_MS } from "./shutterGuard";

afterEach(() => { vi.useRealTimers(); });

it("one photo per burst: busy while saving, then a cool-off", () => {
  // The tester's bursts: 2 and 3 taps at 0, 40 and 120 ms apart; a save takes ~60 ms
  for (const [taps, gap] of [[2, 0], [3, 0], [2, 40], [3, 40], [2, 120], [3, 120]]) {
    const g = new ShutterGuard();
    let photos = 0;
    for (let i = 0; i < taps; i++) {
      const t = i * gap;
      if (g.press(t)) { photos++; g.done(t + 60); }
    }
    expect(photos, `${taps}×${gap}`).toBe(1);
  }
  // A deliberate next photo, after the cool-off, counts
  const g = new ShutterGuard();
  expect(g.press(0)).toBe(true);
  g.done(60);
  expect(g.press(60 + COOL_MS - 1)).toBe(false);
  expect(g.press(60 + COOL_MS)).toBe(true);
});

it("after the camera closes, taps land on nothing for a moment, then work again", () => {
  vi.useFakeTimers();
  // On a page the swallow sits first (the window, capturing); here, the same by adding it first
  const page = new EventTarget();
  let clicks = 0;
  swallowTaps(SWALLOW_MS, page);
  page.addEventListener("click", () => clicks++);
  page.dispatchEvent(new Event("click", { cancelable: true }));
  expect(clicks).toBe(0);
  vi.advanceTimersByTime(SWALLOW_MS);
  page.dispatchEvent(new Event("click"));
  expect(clicks).toBe(1);
});
