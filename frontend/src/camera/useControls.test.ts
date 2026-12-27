import { expect, it, vi } from "vitest";
import { runHook } from "../studio/hookRunner.testutil";
import { evAfterDrag } from "./controls";
import type { CameraSource } from "./source";
import { useControls } from "./useControls";

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("../studio/hookRunner.testutil")).hooks }));

const range = { min: -2, max: 2, step: 0.1 };
const setExposureBias = vi.fn(async () => true);
const setFocusExposurePoint = vi.fn(async () => true);
const source = { capabilities: async () => ({ exposure: { compensation: range } }), setExposureBias, setFocusExposurePoint } as unknown as CameraSource;

it("a tap focuses and keeps the brightness, from where a drag goes on; only 0 itself resets it", async () => {
  const hook = runHook(() => useControls(source, 1));
  await Promise.resolve();
  hook.now.setEv(1);
  await hook.now.tap({ x: 0.3, y: 0.4 });
  expect(setFocusExposurePoint).toHaveBeenLastCalledWith({ x: 0.3, y: 0.4 });
  expect(hook.now.ev).toBe(1);
  expect(setExposureBias).toHaveBeenCalledTimes(1);
  // 7.5% of the picture's height up, of a range of 4 EV
  hook.now.setEv(evAfterDrag(hook.now.ev, -30, 400, range));
  expect(hook.now.ev).toBeCloseTo(1.3);
  hook.now.setEv(0);
  expect(hook.now.ev).toBe(0);
  expect(setExposureBias).toHaveBeenLastCalledWith(0);
});
