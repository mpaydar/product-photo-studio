import { afterEach, expect, it, vi } from "vitest";
import { askMotionForBlind } from "./useLevel";

afterEach(() => { vi.unstubAllGlobals(); });

it("a blind round asks for motion and orientation at once, in the tap; never otherwise; a no or a throw goes on", () => {
  const calls: string[] = [];
  vi.stubGlobal("DeviceMotionEvent", { requestPermission: () => { calls.push("motion"); return Promise.resolve("denied"); } });
  vi.stubGlobal("DeviceOrientationEvent", { requestPermission: () => { calls.push("orientation"); throw new Error("not from a tap"); } });
  askMotionForBlind(false);
  expect(calls).toEqual([]);
  expect(() => askMotionForBlind(true)).not.toThrow();
  // Both asked synchronously, before anything is awaited (the camera's own request comes after)
  expect(calls).toEqual(["motion", "orientation"]);
  vi.stubGlobal("DeviceMotionEvent", undefined);
  vi.stubGlobal("DeviceOrientationEvent", {});
  expect(() => askMotionForBlind(true)).not.toThrow();
});
