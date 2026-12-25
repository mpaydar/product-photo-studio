import { expect, it } from "vitest";
import { confirm, controlsOf, describeControls, mainBack, rangeOf, readControls, snap, took, type ControlTrack } from "./capabilities";

const ALL = { focusMode: true, exposureMode: true, whiteBalanceMode: true, pointsOfInterest: true, exposureCompensation: true, colorTemperature: true, contrast: true, zoom: true, torch: true, focusDistance: true };

// As Chrome on an Android phone reports a typical main back camera
const android = {
  focusMode: ["manual", "single-shot", "continuous"], exposureMode: ["manual", "continuous"], whiteBalanceMode: ["manual", "continuous"],
  exposureCompensation: { min: -2, max: 2, step: 0.1666 }, colorTemperature: { min: 2850, max: 7000, step: 50 },
  contrast: { min: 0, max: 100, step: 1 }, zoom: { min: 1, max: 8, step: 0.1 }, torch: true, focusDistance: { min: 0.1, max: 10, step: 0.01 },
};

it("Android Chrome's main camera: every control it reports, and tap only with points of interest", () => {
  const c = controlsOf(ALL, android, { imageWidth: { min: 160, max: 4000, step: 1 }, imageHeight: { min: 120, max: 3000, step: 1 }, fillLightMode: ["auto", "off", "flash"] }, true);
  expect(c.focus).toEqual({ modes: ["manual", "single-shot", "continuous"], tap: true, lock: true, distance: { min: 0.1, max: 10, step: 0.01 } });
  expect(c.exposure.tap).toBe(true);
  expect(c.exposure.lock).toBe(true);
  expect(c.exposure.compensation?.max).toBe(2);
  expect(c.whiteBalance.temperature?.min).toBe(2850);
  expect(c.zoom?.max).toBe(8);
  expect(c.torch).toBe(true);
  expect(c.still).toEqual({ takePhoto: true, width: { min: 160, max: 4000, step: 1 }, height: { min: 120, max: 3000, step: 1 }, flash: true });
  expect(c.any).toBe(true);
  // No points of interest: focus and exposure still lock, but a tap can't say where
  const noPoi = controlsOf({ ...ALL, pointsOfInterest: false }, android);
  expect(noPoi.focus.tap).toBe(false);
  expect(noPoi.focus.lock).toBe(true);
});

it("iPhone Safari's likely answer: nothing live, so everything is done on the photo", () => {
  const c = controlsOf({ width: true, height: true, facingMode: true }, { width: { min: 1, max: 4032, step: 1 }, facingMode: ["environment"] });
  expect(c.any).toBe(false);
  expect(c.focus).toEqual({ modes: [], tap: false, lock: false, distance: undefined });
  expect(c.zoom).toBeUndefined();
  expect(c.torch).toBe(false);
  expect(describeControls(c).at(-1)).toBe("camera controls: none live (done on the photo)");
});

it("never trusts a report on its own: the browser must know the constraint, and the values must be real", () => {
  // The camera says zoom, the browser doesn't know it
  expect(controlsOf({}, android).zoom).toBeUndefined();
  expect(controlsOf({}, android).any).toBe(false);
  // Malformed ranges
  expect(rangeOf({ min: 1, max: 1, step: 0.1 })).toBeUndefined();
  expect(rangeOf({ min: 2, max: 1 })).toBeUndefined();
  expect(rangeOf({ min: "1", max: 8 })).toBeUndefined();
  expect(rangeOf({ min: 0, max: Infinity })).toBeUndefined();
  expect(rangeOf(null)).toBeUndefined();
  expect(rangeOf({ min: 1, max: 3 })).toEqual({ min: 1, max: 3, step: 0.02 }); // no step: 1/100 of it
  // Unknown modes are dropped; a torch reported as [false] isn't one
  expect(controlsOf(ALL, { focusMode: ["continuous", "magic"] }).focus.modes).toEqual(["continuous"]);
  expect(controlsOf(ALL, { torch: [false] }).torch).toBe(false);
  expect(controlsOf(ALL, { torch: [false, true] }).torch).toBe(true);
  // Lock needs a way back: manual alone isn't a lock the seller can undo
  expect(controlsOf(ALL, { focusMode: ["manual"] }).focus.lock).toBe(false);
});

it("snaps a value onto the camera's range and step, and checks it took", () => {
  const ev = { min: -2, max: 2, step: 0.5 };
  expect(snap(0.7, ev)).toBe(0.5);
  expect(snap(9, ev)).toBe(2);
  expect(snap(-9, ev)).toBe(-2);
  expect(took(0.5, 0.5, ev)).toBe(true);
  expect(took(0.5, 0.7, ev)).toBe(true); // within half a step
  expect(took(0.5, 1, ev)).toBe(false);
  expect(took("manual", "continuous")).toBe(false);
  expect(took("manual", "manual")).toBe(true);
});

const fakeTrack = (settings: Record<string, unknown>, apply: (c: Record<string, unknown>) => void | Promise<void>, caps = {}): ControlTrack => ({
  getCapabilities: () => caps,
  getSettings: () => settings,
  applyConstraints: async ({ advanced }) => { await apply(advanced[0]); },
});

it("confirm: true only when the camera reports what was asked; never throws", async () => {
  const s: Record<string, unknown> = { zoom: 1 };
  const obeys = fakeTrack(s, (c) => { Object.assign(s, c); });
  expect(await confirm(obeys, "zoom", 2.04, { min: 1, max: 8, step: 0.1 })).toBe(true);
  expect(s.zoom).toBe(2);
  // Says yes, does nothing
  expect(await confirm(fakeTrack({ zoom: 1 }, () => undefined), "zoom", 2, { min: 1, max: 8, step: 0.1 })).toBe(false);
  // Refuses
  expect(await confirm(fakeTrack({}, () => Promise.reject(new Error("OverconstrainedError"))), "torch", true)).toBe(false);
});

it("readControls: a track with no getCapabilities, or one that throws, gives all off", async () => {
  const bare: ControlTrack = { getSettings: () => ({}), applyConstraints: async () => undefined };
  expect((await readControls(bare, ALL)).any).toBe(false);
  const throws: ControlTrack = { ...bare, getCapabilities: () => { throw new Error("no"); } };
  expect((await readControls(throws, ALL)).any).toBe(false);
  expect((await readControls(fakeTrack({}, () => undefined, android), ALL)).zoom?.max).toBe(8);
});

it("the main back lens, from the labels a page gets", () => {
  const iphone = [
    { deviceId: "f", label: "Front Camera" }, { deviceId: "u", label: "Back Ultra Wide Camera" },
    { deviceId: "d", label: "Back Dual Wide Camera" }, { deviceId: "m", label: "Back Camera" }, { deviceId: "t", label: "Back Telephoto Camera" },
  ];
  expect(mainBack(iphone)?.deviceId).toBe("m");
  const android = [{ deviceId: "1", label: "camera2 1, facing front" }, { deviceId: "2", label: "camera2 2, facing back" }, { deviceId: "0", label: "camera2 0, facing back" }];
  expect(mainBack(android)?.deviceId).toBe("0");
  // No labels (before permission) but the browser says which way it faces
  expect(mainBack([{ deviceId: "a", label: "", facing: "user" }, { deviceId: "b", label: "", facing: "environment" }])?.deviceId).toBe("b");
  // A computer's webcam: nothing says back
  expect(mainBack([{ deviceId: "w", label: "FaceTime HD Camera" }])).toBeUndefined();
  // Only odd lenses: still one of them
  expect(mainBack([{ deviceId: "u", label: "Back Ultra Wide Camera" }])?.deviceId).toBe("u");
});
