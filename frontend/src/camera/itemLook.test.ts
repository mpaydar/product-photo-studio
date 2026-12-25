import { beforeEach, expect, it } from "vitest";
import { controlsOf } from "./capabilities";
import { applyLook, freeLook, keepLook, lookFor, releaseLook, resetLooks } from "./itemLook";
import type { CameraSource } from "./source";

const ALL = { exposureMode: true, whiteBalanceMode: true, exposureTime: true, iso: true, colorTemperature: true };
const android = controlsOf(ALL, {
  exposureMode: ["manual", "continuous"], whiteBalanceMode: ["manual", "continuous"],
  exposureTime: { min: 1, max: 10000, step: 1 }, iso: { min: 50, max: 3200, step: 1 }, colorTemperature: { min: 2850, max: 7000, step: 50 },
});
const iphoneWeb = controlsOf({}, {});

function fakeSource() {
  const calls: unknown[] = [];
  const s = {
    setManualExposure: async (m: unknown) => { calls.push(["exposure", m]); return true; },
    setWhiteBalance: async (w: unknown) => { calls.push(["wb", w]); return true; },
  } as unknown as CameraSource;
  return { s, calls };
}

beforeEach(() => resetLooks());

it("the item's first photo sets its look; later photos don't change it", () => {
  expect(keepLook("a", { source: "web", iso: 200, exposureTime: 10, kelvin: 5000 })).toEqual({ iso: 200, durationMs: 10, kelvin: 5000 });
  keepLook("a", { source: "web", iso: 800, exposureTime: 30, kelvin: 3200 });
  expect(lookFor("a")).toEqual({ iso: 200, durationMs: 10, kelvin: 5000 });
  expect(lookFor("b")).toBeUndefined();
  // A camera that says nothing about its settings: nothing to keep
  expect(keepLook("c", { source: "web" })).toBeUndefined();
});

it("set again on a camera that can: manual exposure and kelvin; nothing where it can't", async () => {
  const { s, calls } = fakeSource();
  expect(await applyLook(s, android, { iso: 200, durationMs: 10, kelvin: 5000 })).toBe(true);
  expect(calls).toEqual([["exposure", { iso: 200, durationMs: 10 }], ["wb", { kelvin: 5000 }]]);
  const other = fakeSource();
  expect(await applyLook(other.s, iphoneWeb, { iso: 200, durationMs: 10, kelvin: 5000 })).toBe(false);
  expect(other.calls).toEqual([]);
});

it("let go: back to auto, and the item isn't locked again", async () => {
  keepLook("a", { source: "web", iso: 200, exposureTime: 10, kelvin: 5000 });
  releaseLook("a");
  expect(lookFor("a")).toBeUndefined();
  expect(keepLook("a", { source: "web", iso: 400, exposureTime: 20, kelvin: 4000 })).toBeUndefined();
  const { s, calls } = fakeSource();
  await freeLook(s);
  expect(calls).toEqual([["exposure", "auto"], ["wb", "auto"]]);
});
