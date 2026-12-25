import { expect, it } from "vitest";
import type { CameraSource } from "../source";
import { zoomKeepingLidar } from "./lidarZoom";

/** A camera that can't measure at 2x, or can. */
function camera({ at2 = false, on = true } = {}) {
  const now = { on, zoom: 1, busy: false, asked: 0 };
  const source = {
    setZoom: async (z: number) => { now.zoom = z; if (z !== 1 && !at2) now.on = false; return true; },
    distance: async () => ({ available: true, on: now.on, failed: false, zoom: now.zoom }),
    measureDistance: async (want: boolean) => { now.asked++; if (now.busy) return undefined; now.on = want; return true; },
  } as unknown as CameraSource;
  const lost = { current: false };
  return { now, lost, press: (z: number) => zoomKeepingLidar(source, z, now.on, lost) };
}

it("LiDAR that 2x switched off comes back at 1x", async () => {
  const c = camera();
  await c.press(2);
  expect(c.now.on).toBe(false);
  await c.press(2); // again: nothing new
  expect(c.now.asked).toBe(0);
  await c.press(1);
  expect(c.now.on).toBe(true);
  expect(c.lost.current).toBe(false);
});

it("LiDAR that the seller switched off stays off", async () => {
  const c = camera({ on: false });
  await c.press(2);
  await c.press(1);
  expect(c.now).toMatchObject({ on: false, asked: 0 });
  // Lost to 2x, then the seller's own press on the LiDAR button (it clears `lost`): theirs counts
  const d = camera();
  await d.press(2);
  d.lost.current = false;
  await d.press(1);
  expect(d.now.asked).toBe(0);
});

it("a phone that measures at 2x is left alone, and a refusal is tried again", async () => {
  const c = camera({ at2: true });
  await c.press(2);
  await c.press(1);
  expect(c.now).toMatchObject({ on: true, asked: 0 });
  const d = camera();
  await d.press(2);
  d.now.busy = true;
  await d.press(1);
  expect(d.now.on).toBe(false);
  d.now.busy = false;
  await d.press(1);
  expect(d.now.on).toBe(true);
});
