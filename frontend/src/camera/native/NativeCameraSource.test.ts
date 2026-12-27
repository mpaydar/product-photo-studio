import { afterEach, expect, it, vi } from "vitest";
import type { StudioCameraPlugin } from "./definitions";
import { studioCamera, studioCameraWeb } from "./definitions";
import { NativeCameraSource } from "./NativeCameraSource";
import { cameraSource } from "./pick";
import { WebCameraSource } from "../source";
import { canUseCamera } from "../views";

// The plugin as the contract says, recording every call
function fakePlugin(over: Partial<Record<keyof StudioCameraPlugin, unknown>> = {}) {
  const calls: [string, unknown][] = [];
  const handlers: Record<string, (data?: { width?: number; height?: number }) => void> = {};
  const base: Record<string, unknown> = {
    start: async (o: unknown) => { calls.push(["start", o]); return { width: 4032, height: 3024, lens: "Back Camera" }; },
    capabilities: async () => ({
      supported: { focusMode: true, exposureMode: true, whiteBalanceMode: true, pointsOfInterest: true, exposureCompensation: true, colorTemperature: true, zoom: true, torch: true, exposureTime: true, iso: true },
      caps: { focusMode: ["manual", "single-shot", "continuous"], exposureMode: ["manual", "continuous"], whiteBalanceMode: ["manual", "continuous"],
        exposureCompensation: { min: -8, max: 8, step: 0.1 }, colorTemperature: { min: 2500, max: 8000, step: 50 }, zoom: { min: 1, max: 15, step: 0.1 }, torch: true },
      photo: { imageWidth: { min: 640, max: 8064, step: 1 }, imageHeight: { min: 480, max: 6048, step: 1 } },
    }),
    listLenses: async () => ({ lenses: [{ id: "uw", label: "Back Ultra Wide Camera", kind: "ultraWide", zoom: 0.5, minFocusM: 0.02 }, { id: "w", label: "Back Camera", kind: "wide" }], current: "w", main: "w" }),
    addListener: async (e: string, f: () => void) => { handlers[e] = f; return { remove: async () => { delete handlers[e]; } }; },
    capture: async () => ({ webPath: "capacitor://localhost/_capacitor_file_/tmp/p.jpg", width: 8064, height: 6048, mimeType: "image/jpeg", exif: { ISOSpeedRatings: [100] }, lens: "Back Camera", iso: 100, durationMs: 8 }),
    ...over,
  };
  const plugin = new Proxy(base, { get: (t, k: string) => t[k] ?? (async (o?: unknown) => { calls.push([k, o]); }) }) as unknown as StudioCameraPlugin;
  return { plugin, calls, handlers };
}

afterEach(() => { vi.unstubAllGlobals(); });

it("in a browser there's no plugin: the web camera, as today", () => {
  expect(studioCamera()).toBeUndefined();
  expect(cameraSource(() => null)).toBeInstanceOf(WebCameraSource);
  // In the app shell with the plugin: the native one
  const { plugin } = fakePlugin();
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { StudioCamera: plugin } });
  expect(cameraSource(() => null)).toBeInstanceOf(NativeCameraSource);
});

it("the web stub says unavailable to everything", async () => {
  await expect(studioCameraWeb.start({ rect: { x: 0, y: 0, width: 1, height: 1 } })).rejects.toMatchObject({ code: "unavailable" });
  await expect(studioCameraWeb.capture({})).rejects.toMatchObject({ code: "unavailable" });
});

it("starts behind the page in the picture box; maps the plugin's capabilities to the same controls as the web", async () => {
  const { plugin, calls } = fakePlugin();
  const src = new NativeCameraSource(plugin);
  expect(src.behind).toBe(true);
  src.place({ x: 0, y: 80, width: 390, height: 520 });
  await src.start();
  expect(calls[0]).toEqual(["start", { lens: undefined, rect: { x: 0, y: 80, width: 390, height: 520 } }]);
  expect(src.size()).toEqual({ width: 4032, height: 3024 });
  expect(src.label()).toBe("Back Camera");
  const c = await src.capabilities();
  expect(c.focus.tap && c.focus.lock && c.exposure.lock && c.whiteBalance.lock).toBe(true);
  expect(c.exposure.compensation?.max).toBe(8);
  expect(c.zoom?.max).toBe(15);
  expect(c.torch).toBe(true);
  src.place({ x: 0, y: 60, width: 390, height: 520 });
  expect(calls.at(-1)).toEqual(["setPreviewRect", { x: 0, y: 60, width: 390, height: 520 }]);
});

it("each control is one plugin call: point, the three locks, bias, manual and auto, kelvin, zoom, torch", async () => {
  const { plugin, calls } = fakePlugin();
  const src = new NativeCameraSource(plugin);
  await src.start();
  calls.length = 0;
  await src.setFocusExposurePoint({ x: 0.2, y: 0.7 });
  await src.setLock("focus", true);
  await src.setLock("exposure", true);
  await src.setLock("whiteBalance", true);
  await src.setLock("focus", false);
  await src.setExposureBias(-0.7);
  await src.setManualExposure({ iso: 64, durationMs: 4 });
  await src.setManualExposure("auto");
  await src.setWhiteBalance({ kelvin: 5200, tint: 4 });
  await src.setWhiteBalance("auto");
  await src.setZoom(2);
  await src.setTorch(true);
  expect(calls.map((c) => c[0])).toEqual(["setFocusExposurePoint", "lockFocus", "lockExposure", "lockWhiteBalance", "unlockFocus", "setExposureBias",
    "setManualExposure", "setAutoExposure", "setWhiteBalance", "setAutoWhiteBalance", "setZoom", "setTorch"]);
  expect(calls[0][1]).toEqual({ x: 0.2, y: 0.7 });
  expect(calls[8][1]).toEqual({ kelvin: 5200, tint: 4 });
  expect(src.exposureBias()).toBe(-0.7);
});

it("a refused call says false; nothing is sent once stopped", async () => {
  const { plugin, calls } = fakePlugin({ setZoom: async () => { throw Object.assign(new Error("unsupported"), { code: "unsupported" }); } });
  const src = new NativeCameraSource(plugin);
  await src.start();
  expect(await src.setZoom(20)).toBe(false);
  src.stop();
  const n = calls.length;
  expect(await src.setTorch(true)).toBe(false);
  expect(calls.slice(n).map((c) => c[0])).toEqual([]);
});

it("start errors: denied, a lens that won't open, and a stop while starting", async () => {
  const denied = new NativeCameraSource(fakePlugin({ start: async () => { throw Object.assign(new Error("x"), { code: "denied" }); } }).plugin);
  await expect(denied.start()).rejects.toMatchObject({ code: "denied" });
  const lens = new NativeCameraSource(fakePlugin({ start: async () => { throw new Error("x"); } }).plugin);
  await expect(lens.start({ lensId: "tele" })).rejects.toMatchObject({ code: "lens" });
  let go: () => void = () => undefined;
  const slow = fakePlugin({ start: () => new Promise((r) => { go = () => r({ width: 1, height: 1, lens: "Back Camera" }); }) });
  const src = new NativeCameraSource(slow.plugin);
  const started = src.start();
  src.stop();
  go();
  await expect(started).rejects.toMatchObject({ code: "stopped" });
  expect(src.alive()).toBe(false);
});

it("events: iOS taking the camera, an interruption, a turn", async () => {
  const { plugin, handlers } = fakePlugin();
  const src = new NativeCameraSource(plugin);
  await src.start();
  await Promise.resolve();
  const seen: string[] = [];
  for (const e of ["ended", "mute", "unmute", "size"] as const) src.on(e, () => seen.push(e));
  handlers.interrupted();
  handlers.resumed();
  handlers.size();
  handlers.ended();
  expect(seen).toEqual(["mute", "unmute", "size", "ended"]);
});

it("a turn brings the picture's new size with it", async () => {
  const { plugin, handlers } = fakePlugin();
  const src = new NativeCameraSource(plugin);
  await src.start();
  await Promise.resolve();
  handlers.size({ width: 3024, height: 4032 });
  expect(src.size()).toEqual({ width: 3024, height: 4032 });
});

it("an old start that answers late never stops the newer one", async () => {
  const answers: (() => void)[] = [];
  const { plugin, calls } = fakePlugin({ start: () => new Promise((r) => { answers.push(() => r({ width: 1, height: 1, lens: "Back Camera" })); }) });
  const src = new NativeCameraSource(plugin);
  const first = src.start();
  const second = src.start();
  answers[0]();
  await expect(first).rejects.toMatchObject({ code: "stopped" });
  answers[1]();
  await second;
  expect(src.alive()).toBe(true);
  expect(calls.map((c) => c[0])).not.toContain("stop");
  // Closed while the newest was still starting: that one is stopped
  const third = src.start();
  src.stop();
  answers[2]();
  await expect(third).rejects.toMatchObject({ code: "stopped" });
  expect(calls.filter((c) => c[0] === "stop")).toHaveLength(2);
});

it("the photo's file is given back once read, also when reading it fails", async () => {
  for (const fetching of [async () => ({ ok: true, blob: async () => new Blob(["jpeg"]) }), async () => ({ ok: false }), async () => { throw new Error("x"); }]) {
    const { plugin, calls } = fakePlugin();
    const src = new NativeCameraSource(plugin);
    await src.start();
    vi.stubGlobal("fetch", fetching);
    await src.capture();
    expect(calls.at(-1)).toEqual(["releasePhoto", { webPath: "capacitor://localhost/_capacitor_file_/tmp/p.jpg" }]);
  }
});

it("lenses and capture: the plugin's main lens; the full-size file with its EXIF", async () => {
  const { plugin } = fakePlugin();
  const src = new NativeCameraSource(plugin);
  await src.start();
  const lenses = await src.listLenses();
  expect(lenses.main?.deviceId).toBe("w");
  expect(lenses.all[0]).toMatchObject({ kind: "ultraWide", zoom: 0.5, minFocusM: 0.02 });
  vi.stubGlobal("fetch", async () => ({ ok: true, blob: async () => new Blob(["jpeg"], { type: "image/jpeg" }) }));
  const got = await src.capture();
  expect(got?.width).toBe(8064);
  expect(got?.exif).toEqual({ ISOSpeedRatings: [100] });
  expect(got?.meta).toMatchObject({ source: "native", lens: "Back Camera", iso: 100, exposureTime: 8 });
});

it("the iPhone app's camera counts as one where the browser hides its own (plain http on the same Wi-Fi)", () => {
  vi.stubGlobal("isSecureContext", false);
  expect(canUseCamera()).toBe(false);
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { StudioCamera: fakePlugin().plugin } });
  expect(canUseCamera()).toBe(true);
});

it("the distance comes with the running camera's closest focus, and without one when the phone doesn't say", async () => {
  const answers = [{ available: true, on: true, failed: false, metres: 0.12, zoom: 2, minFocusM: 0.2 }, { available: false, on: false, failed: false, zoom: 1 }];
  const { plugin } = fakePlugin({ distance: async () => answers.shift() });
  const src = new NativeCameraSource(plugin);
  expect(await src.distance()).toBeUndefined(); // not running yet
  await src.start();
  expect(await src.distance()).toMatchObject({ metres: 0.12, minFocusM: 0.2 });
  expect((await src.distance())?.minFocusM).toBeUndefined();
});

it("the box goes along to the distance and the photo; the photo's map comes with it, and never costs the photo", async () => {
  const info = { v: 1, from: "photo", width: 576, height: 768, dt_ms: 0 };
  const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, asked: unknown[] = [];
  const { plugin } = fakePlugin({
    distance: async (o: unknown) => { asked.push(o); return { available: true, on: true, failed: false, metres: 0.4 }; },
    capture: async (o: { box?: unknown }) => { asked.push(o.box); return { webPath: "photo", width: 6048, height: 8064, mimeType: "image/jpeg", exif: {}, lens: "", tookMs: 700, depth: { webPath: "map", info, measured: 0.9 } }; },
  });
  let mapThere = true;
  vi.stubGlobal("fetch", async (u: string) => new Response(u === "map" ? "12345678" : "jpeg", { status: u === "map" && !mapThere ? 404 : 200 }));
  const src = new NativeCameraSource(plugin);
  await src.start();
  await src.distance(box);
  const got = await src.capture({ box });
  expect(asked).toEqual([{ box }, box]);
  expect(got?.depth?.info).toEqual(info);
  expect(got?.depth?.map.size).toBe(8);
  expect(got?.meta).toMatchObject({ depth: { from: "photo", width: 576, height: 768, ageMs: 0, measured: 0.9 }, noDepth: undefined, tookMs: 700 });
  mapThere = false;
  const without = await src.capture({ box });
  expect(without?.blob.size).toBe(4);
  expect([without?.depth, without?.meta.depth, without?.meta.noDepth]).toEqual([undefined, undefined, "none"]);
});
