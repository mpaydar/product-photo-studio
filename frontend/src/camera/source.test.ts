import { afterEach, expect, it, vi } from "vitest";
import { CameraError, WebCameraSource } from "./source";

// A camera as Chrome on Android reports one, with its settings following what's applied
function fakeCamera(opts: { caps?: Record<string, unknown>; supported?: Record<string, boolean>; gum?: (c: MediaStreamConstraints) => Promise<unknown>; play?: () => Promise<void> } = {}) {
  const applied: Record<string, unknown>[] = [];
  const settings: Record<string, unknown> = { deviceId: "cam0", focusMode: "continuous", exposureMode: "continuous", exposureCompensation: 0, focusDistance: 0.4, exposureTime: 100, iso: 200 };
  const listeners: Record<string, (() => void)[]> = {};
  const track = {
    kind: "video", label: "camera2 0, facing back", readyState: "live",
    getCapabilities: () => opts.caps ?? {
      focusMode: ["manual", "single-shot", "continuous"], exposureMode: ["manual", "continuous"], whiteBalanceMode: ["manual", "continuous"],
      exposureCompensation: { min: -2, max: 2, step: 0.5 }, focusDistance: { min: 0.1, max: 10, step: 0.01 },
      exposureTime: { min: 1, max: 10000, step: 1 }, iso: { min: 50, max: 3200, step: 1 }, colorTemperature: { min: 2850, max: 7000, step: 50 },
    },
    getSettings: () => ({ ...settings }),
    applyConstraints: async (c: { advanced: Record<string, unknown>[] }) => { applied.push(c.advanced[0]); Object.assign(settings, c.advanced[0]); },
    addEventListener: (e: string, f: () => void) => { (listeners[e] ??= []).push(f); },
    stop: vi.fn(),
  };
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  const asked: MediaStreamConstraints[] = [];
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: (c: MediaStreamConstraints) => { asked.push(c); return opts.gum ? opts.gum(c) : Promise.resolve(stream); },
      getSupportedConstraints: () => opts.supported ?? { focusMode: true, exposureMode: true, whiteBalanceMode: true, pointsOfInterest: true, exposureCompensation: true, focusDistance: true, exposureTime: true, iso: true, colorTemperature: true },
      enumerateDevices: async () => [
        { kind: "videoinput", deviceId: "cam2", label: "camera2 2, facing back" }, { kind: "videoinput", deviceId: "cam0", label: "camera2 0, facing back" },
        { kind: "videoinput", deviceId: "cam1", label: "camera2 1, facing front" }, { kind: "audioinput", deviceId: "mic", label: "mic" },
      ],
    },
  });
  const video = { srcObject: null as unknown, videoWidth: 1920, videoHeight: 1080, paused: false, play: opts.play ?? (async () => undefined), onresize: null as unknown };
  const source = new WebCameraSource(() => video as unknown as HTMLVideoElement);
  return { source, track, applied, settings, asked, video, fire: (e: string) => listeners[e]?.forEach((f) => f()) };
}

afterEach(() => { vi.unstubAllGlobals(); });

it("starts on the back camera, or on a given lens; says why when it can't", async () => {
  const cam = fakeCamera();
  await cam.source.start();
  expect(cam.asked[0].video).toMatchObject({ facingMode: { ideal: "environment" } });
  expect(cam.source.size()).toEqual({ width: 1920, height: 1080 });
  await cam.source.start({ lensId: "cam2" });
  expect(cam.asked[1].video).toMatchObject({ deviceId: { exact: "cam2" } });
  expect(cam.track.stop).toHaveBeenCalled(); // the first one let go
  const denied = fakeCamera({ gum: () => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })) });
  await expect(denied.source.start()).rejects.toEqual(new CameraError("denied"));
  const lens = fakeCamera({ gum: () => Promise.reject(new Error("OverconstrainedError")) });
  await expect(lens.source.start({ lensId: "x" })).rejects.toMatchObject({ code: "lens" });
  const play = fakeCamera({ play: () => Promise.reject(new Error("NotAllowedError")) });
  await expect(play.source.start()).rejects.toMatchObject({ code: "play" });
});

it("a camera stopped while the browser was still asking: let go at once", async () => {
  let answer: (s: unknown) => void = () => undefined;
  const cam = fakeCamera({ gum: () => new Promise((r) => { answer = r; }) });
  const started = cam.source.start();
  cam.source.stop();
  answer({ getVideoTracks: () => [cam.track], getTracks: () => [cam.track] });
  await expect(started).rejects.toMatchObject({ code: "stopped" });
  expect(cam.track.stop).toHaveBeenCalled();
});

it("ended, muted and unmuted come through; a dead camera asks to restart when shown again", async () => {
  const cam = fakeCamera();
  await cam.source.start();
  const seen: string[] = [];
  const off = cam.source.on("ended", () => seen.push("ended"));
  cam.source.on("mute", () => seen.push("mute"));
  cam.fire("mute");
  cam.fire("ended");
  off();
  cam.fire("ended");
  expect(seen).toEqual(["mute", "ended"]);
  expect(await cam.source.wake()).toBe("ok");
  cam.track.readyState = "ended";
  expect(await cam.source.wake()).toBe("restart");
});

it("focus and exposure at a point, AE/AF lock at the current values, and a new point hands them back", async () => {
  const cam = fakeCamera();
  await cam.source.start();
  const c = await cam.source.capabilities();
  expect(c.focus.tap).toBe(true);
  expect(await cam.source.setFocusExposurePoint({ x: 0.3, y: 0.6 })).toBe(true);
  expect(cam.applied.at(-1)).toEqual({ pointsOfInterest: [{ x: 0.3, y: 0.6 }], focusMode: "single-shot", exposureMode: "continuous" });
  expect(await cam.source.setLock("focus", true)).toBe(true);
  expect(cam.applied.at(-1)).toEqual({ focusMode: "manual", focusDistance: 0.4 });
  expect(await cam.source.setLock("exposure", true)).toBe(true);
  expect(cam.applied.at(-1)).toEqual({ exposureMode: "manual", exposureTime: 100, iso: 200 });
  const n = cam.applied.length;
  await cam.source.setFocusExposurePoint({ x: 0.5, y: 0.5 });
  expect(cam.applied.slice(n)).toEqual([{ focusMode: "continuous" }, { exposureMode: "continuous" }, { pointsOfInterest: [{ x: 0.5, y: 0.5 }], focusMode: "single-shot", exposureMode: "continuous" }]);
  expect(await cam.source.setLock("whiteBalance", true)).toBe(true);
  expect(cam.applied.at(-1)).toEqual({ whiteBalanceMode: "manual" });
});

it("exposure bias, manual exposure (100 µs units), white balance by kelvin; only what the camera has", async () => {
  const cam = fakeCamera();
  await cam.source.start();
  expect(await cam.source.setExposureBias(1)).toBe(true);
  expect(cam.applied.at(-1)).toEqual({ exposureCompensation: 1 });
  const n = cam.applied.length;
  expect(await cam.source.setExposureBias(1)).toBe(true); // the same: not sent again
  expect(cam.applied.length).toBe(n);
  expect(await cam.source.setManualExposure({ iso: 400, durationMs: 8 })).toBe(true);
  expect(cam.applied.at(-1)).toEqual({ exposureMode: "manual", exposureTime: 80, iso: 400 });
  expect(await cam.source.setWhiteBalance({ kelvin: 5000 })).toBe(true);
  expect(cam.applied.at(-1)).toEqual({ whiteBalanceMode: "manual", colorTemperature: 5000 });
  expect(await cam.source.setWhiteBalance("auto")).toBe(true);
  // No zoom, no torch reported: refused, nothing sent
  const m = cam.applied.length;
  expect(await cam.source.setZoom(2)).toBe(false);
  expect(await cam.source.setTorch(true)).toBe(false);
  expect(cam.applied.length).toBe(m);
});

it("an iPhone-like camera that reports nothing: every control says no and sends nothing", async () => {
  const cam = fakeCamera({ caps: { width: { min: 1, max: 4032, step: 1 } }, supported: { width: true } });
  await cam.source.start();
  expect((await cam.source.capabilities()).any).toBe(false);
  expect(await cam.source.setFocusExposurePoint({ x: 0.5, y: 0.5 })).toBe(false);
  expect(await cam.source.setLock("focus", true)).toBe(false);
  expect(await cam.source.setExposureBias(1)).toBe(false);
  expect(await cam.source.setManualExposure({ iso: 100, durationMs: 10 })).toBe(false);
  expect(cam.applied).toEqual([]);
});

it("lenses: the back ones, the main one, the one in use", async () => {
  const cam = fakeCamera();
  await cam.source.start();
  const l = await cam.source.listLenses();
  expect(l.all.map((x) => x.deviceId)).toEqual(["cam2", "cam0"]);
  expect(l.main?.deviceId).toBe("cam0");
  expect(l.current).toBe("cam0");
});
