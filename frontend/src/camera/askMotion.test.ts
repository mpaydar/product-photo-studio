import { afterEach, expect, it, vi } from "vitest";
import { askMotion } from "./useLevel";

afterEach(() => { vi.unstubAllGlobals(); });

it("a blind round asks for motion and orientation at once, in the tap; never otherwise in a browser; a no or a throw goes on", () => {
  const calls: string[] = [];
  vi.stubGlobal("DeviceMotionEvent", { requestPermission: () => { calls.push("motion"); return Promise.resolve("denied"); } });
  vi.stubGlobal("DeviceOrientationEvent", { requestPermission: () => { calls.push("orientation"); throw new Error("not from a tap"); } });
  askMotion(false);
  expect(calls).toEqual([]);
  expect(() => askMotion(true)).not.toThrow();
  // Both asked synchronously, before anything is awaited (the camera's own request comes after)
  expect(calls).toEqual(["motion", "orientation"]);
  vi.stubGlobal("DeviceMotionEvent", undefined);
  vi.stubGlobal("DeviceOrientationEvent", {});
  expect(() => askMotion(true)).not.toThrow();
});

it("the iPhone app asks each time the camera opens, so the level needs no button", () => {
  const calls: string[] = [];
  const asks = (name: string) => ({ requestPermission: () => { calls.push(name); return Promise.resolve("granted"); } });
  vi.stubGlobal("DeviceMotionEvent", asks("motion"));
  vi.stubGlobal("DeviceOrientationEvent", asks("orientation"));
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  askMotion(false);
  askMotion(undefined);
  expect(calls).toEqual(["motion", "orientation", "motion", "orientation"]);
  // A phone without the sensor's questions: the camera opens as before
  vi.stubGlobal("DeviceMotionEvent", undefined);
  vi.stubGlobal("DeviceOrientationEvent", undefined);
  expect(() => askMotion(false)).not.toThrow();
});
