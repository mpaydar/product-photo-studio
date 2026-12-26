import { expect, it } from "vitest";
import { controlsOf } from "./capabilities";
import { canLock, evAfterDrag, gestureOf, GESTURE, landing, lockConstraints, pointOf, tapConstraints, unlockConstraints } from "./controls";

const ALL = { focusMode: true, exposureMode: true, whiteBalanceMode: true, pointsOfInterest: true, exposureCompensation: true, focusDistance: true, exposureTime: true, iso: true };
const android = controlsOf(ALL, {
  focusMode: ["manual", "single-shot", "continuous"], exposureMode: ["manual", "continuous"],
  exposureCompensation: { min: -2, max: 2, step: 0.5 }, focusDistance: { min: 0.1, max: 10, step: 0.01 },
  exposureTime: { min: 1, max: 10000, step: 1 }, iso: { min: 50, max: 3200, step: 1 },
});
const iphone = controlsOf({ zoom: true, torch: true }, { zoom: { min: 1, max: 5, step: 0.1 }, torch: true });

it("a point on the picture, 0..1 from its top left, clamped", () => {
  const box = { left: 10, top: 100, width: 200, height: 400 };
  expect(pointOf(110, 300, box)).toEqual({ x: 0.5, y: 0.5 });
  expect(pointOf(0, 0, box)).toEqual({ x: 0, y: 0 });
  expect(pointOf(999, 999, box)).toEqual({ x: 1, y: 1 });
});

it("a tap focuses (single-shot where offered) and exposes at the point; nothing where the camera can't be pointed", () => {
  expect(tapConstraints(android, { x: 0.25, y: 0.75 })).toEqual({ pointsOfInterest: [{ x: 0.25, y: 0.75 }], focusMode: "single-shot", exposureMode: "continuous" });
  expect(tapConstraints(iphone, { x: 0.5, y: 0.5 })).toBeUndefined();
});

it("a lock holds the camera's current focus and exposure; unlock hands them back", () => {
  expect(canLock(android)).toBe(true);
  expect(canLock(iphone)).toBe(false);
  expect(lockConstraints(android, { focusDistance: 0.3, exposureTime: 120, iso: 400 })).toEqual({ focusMode: "manual", focusDistance: 0.3, exposureMode: "manual", exposureTime: 120, iso: 400 });
  expect(lockConstraints(android, {})).toEqual({ focusMode: "manual", exposureMode: "manual" });
  expect(lockConstraints(iphone, {})).toBeUndefined();
  expect(unlockConstraints(android)).toEqual({ focusMode: "continuous", exposureMode: "continuous" });
  expect(unlockConstraints(iphone)).toBeUndefined();
});

it("drag up brightens; the picture's height spans the range; on the camera's step", () => {
  const r = { min: -2, max: 2, step: 0.5 };
  expect(evAfterDrag(0, -100, 400, r)).toBe(1); // a quarter of the height up: a quarter of 4 EV
  expect(evAfterDrag(0, 100, 400, r)).toBe(-1);
  expect(evAfterDrag(1.5, -400, 400, r)).toBe(2);
  expect(evAfterDrag(0, -30, 400, r)).toBe(0.5); // 0.3 snaps to 0.5
  expect(evAfterDrag(0, -10, 0, r)).toBe(0);
});

it("tap, long press and drag; a drag only after a tap set the point", () => {
  expect(gestureOf(2, 3, 150, true, false)).toBe("tap");
  expect(gestureOf(2, 3, 150, false, false)).toBe("none"); // still down
  expect(gestureOf(0, 0, GESTURE.pressMs, false, false)).toBe("press");
  expect(gestureOf(0, -40, 200, false, true)).toBe("drag");
  // No point yet: a swipe never moves the exposure, and isn't a tap either
  expect(gestureOf(0, -40, 200, false, false)).toBe("none");
  expect(gestureOf(0, -40, 200, true, false)).toBe("none");
  // Sideways is not an exposure drag
  expect(gestureOf(40, 5, 200, false, true)).toBe("none");
});

it("a second finger changes nothing: a pinch is undone, a palm later only ends the pull", () => {
  const first = { id: 1, t: 1000 };
  expect(landing(undefined, { id: 1, primary: true, t: 1000 })).toBe("new");
  expect(landing(first, { id: 2, primary: false, t: 1120 })).toBe("undo");
  expect(landing(first, { id: 2, primary: false, t: 2500 })).toBe("end");
  // The other finger is elsewhere on the screen; or the first one's release never came
  expect(landing(undefined, { id: 2, primary: false, t: 1120 })).toBe("new");
  expect(landing(first, { id: 3, primary: true, t: 9000 })).toBe("new");
});
