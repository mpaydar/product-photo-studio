import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { uploadShot } from "../../items/api";
import type { CaptureMeta } from "../source";
import { loadShots, noteContact, noteSharp, noteShot, pickByHand, shotArrived, shotBack, shotOf, shotReplaced, shotText, takeByHand, useByHand, useShots } from "./shots";

const meta: CaptureMeta = { source: "native", lensKind: "wide", zoom: 2, zoomNative: true, focusPosition: 0.3149, minFocusM: 0.2, focusing: false, lidar: true, distanceM: 0.3342 };
const at = new Date("2026-12-25T20:15:03.120Z");
const shot = (m: CaptureMeta, byHand?: number) => shotOf({ meta: m, width: 3024, height: 4032 }, byHand, at);

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

it("keeps the hand-picked and the measured distance apart, and says which one counts", () => {
  expect(shot(meta, 30)).toEqual({
    taken_at: "2026-12-25T20:15:03.120Z", source: "measured", distance_cm: 33.4, manual_cm: 30, measured_cm: 33.4, lidar_on: true, zoom: 2, zoom_native: true,
    lens: "wide", focus_position: 0.315, focusing: false, closest_focus_cm: 20, width: 3024, height: 4032, iso: null, exposure_ms: null, exposure_bias: null,
    exposure_offset: null, meter_x: null, meter_y: null,
    light_on: null, white_red: null, white_green: null, white_blue: null,
    soft: null, sharp_norm: null, sharp_dir: null, sharp_light: null, edge_contact: null, frame_dx: null, frame_dy: null, frame_scale: null, frame_match: null,
    depth: null, depth_width: null, depth_height: null, depth_age_ms: null, depth_measured: null, no_depth: null, photo_ms: null, level_deg: null, angle_deg: null, released: null, camera_turn: null, screen_turn: null, turn_fits: null,
  });
  expect(shotOf({ meta, width: 1, height: 1 }, undefined, new Date(), { roll: -2.34, pitch: 12.06 })).toMatchObject({ level_deg: -2.3, angle_deg: 12.1, released: null });
  expect(shotOf({ meta, width: 1, height: 1 }, undefined, new Date(), { roll: 0, pitch: 40 }, 0, "right")).toMatchObject({ angle_deg: 40, released: "right" });
  expect(shot({ ...meta, tookMs: 812.4, depth: { from: "stream", width: 240, height: 320, ageMs: 31.6, measured: 0.91234 } })).toMatchObject({ depth: "stream", depth_width: 240, depth_height: 320, depth_age_ms: 32, depth_measured: 0.912, no_depth: null, photo_ms: 812 });
  expect(shot({ ...meta, noDepth: "skipped" })).toMatchObject({ depth: null, no_depth: "skipped" });
  expect(shot({ ...meta, iso: 64, exposureTime: 8.33333, exposureBias: -0.7, torch: false, whiteGains: [2.01234, 1, 1.5], exposureOffset: -0.254, meterPoint: { x: 0.5, y: 0.25 } })).toMatchObject({ exposure_offset: -0.25, meter_x: 0.5, meter_y: 0.25, iso: 64, exposure_ms: 8.333, exposure_bias: -0.7, light_on: false, white_red: 2.012, white_green: 1, white_blue: 1.5 });
  expect(shot(meta)).toMatchObject({ source: "measured", distance_cm: 33.4, manual_cm: null });
  expect(shot({ ...meta, distanceM: undefined }, 30)).toMatchObject({ source: "manual", distance_cm: 30, manual_cm: 30, measured_cm: null });
  expect(shot({ ...meta, distanceM: undefined })).toMatchObject({ source: "none", distance_cm: null, manual_cm: null, measured_cm: null, lidar_on: true });
});

it("says when the camera missed a turn of the screen", () => {
  const turns = (turned: number, screen: number) => shotOf({ meta: { ...meta, turned }, width: 1, height: 1 }, undefined, at, undefined, screen);
  expect(turns(90, 0)).toMatchObject({ camera_turn: 90, screen_turn: 0, turn_fits: true });
  expect(turns(0, 90)).toMatchObject({ camera_turn: 0, screen_turn: 90, turn_fits: true });
  expect(turns(180, -90)).toMatchObject({ camera_turn: 180, screen_turn: 270, turn_fits: true });
  expect(turns(90, 90)).toMatchObject({ turn_fits: false });
  expect(turns(180, 90)).toMatchObject({ turn_fits: false });
});

it("never lets a number look measured when it isn't", () => {
  expect(shotText(shot(meta))).toBe("33 cm measured · 2x");
  expect(shotText(shot(meta, 30))).toBe("33 cm measured · 2x");
  expect(shotText(shot({ ...meta, distanceM: undefined }, 30))).toBe("30 cm by hand · 2x");
  expect(shotText(shot({ ...meta, distanceM: undefined, zoom: 1 }))).toBe("distance not measured · 1x");
});

it("a distance picked by hand is for one photo: that photo keeps it, the next has none", () => {
  const none = { ...meta, distanceM: undefined };
  pickByHand(15);
  const failed = takeByHand();
  expect(failed.cm).toBe(15); // no photo came: still picked
  expect(useByHand.getState().cm).toBe(15);
  const byHand = takeByHand(), first = shot(none, byHand.cm);
  byHand.used();
  expect(useByHand.getState().cm).toBeUndefined();
  pickByHand(20);
  const slow = takeByHand();
  pickByHand(40);
  slow.used(); // picked while the photo was still being saved: for the next one
  expect(useByHand.getState().cm).toBe(40);
  pickByHand(undefined);
  expect(first).toMatchObject({ source: "manual", distance_cm: 15 });
  expect(shot(none, takeByHand().cm)).toMatchObject({ source: "none", distance_cm: null, manual_cm: null });
});

it("sends a guided shot's record too", async () => {
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url !== "/trial/shots") return new Response(JSON.stringify({ images: [{ image_id: "guided" }] }));
    sent.push(JSON.parse(String(init?.body)).id);
    return new Response("{}");
  });
  noteShot("camera-g.jpg", shot(meta, 20));
  await uploadShot("item", new File(["x"], "camera-g.jpg"), { id: "front" });
  await vi.waitFor(() => expect(sent).toEqual(["guided"]));
});

it("is the trial only when its server says so", async () => {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  await loadShots();
  expect(useShots.getState().trial).toBe(false);
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ shots: { p: shot(meta) } })));
  await loadShots();
  expect(useShots.getState()).toMatchObject({ trial: true, shots: { p: { source: "measured" } } });
});

it("sends a record once its photo has an id, and again later after a lost connection", async () => {
  const sent: string[] = [];
  let up = false;
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (!up) throw new TypeError("offline");
    sent.push(JSON.parse(String(init.body)).id);
    return new Response("{}");
  });
  noteShot("camera-a.jpg", shot(meta, 20));
  noteShot("camera-b.jpg", shot(meta, 40));
  await shotArrived("camera-a.jpg", "photo-a");
  expect(sent).toEqual([]);
  expect(useShots.getState().shots["photo-a"].manual_cm).toBe(20);
  up = true;
  await shotArrived("picked.jpg", "photo-x"); // not from this camera
  expect(sent).toEqual([]);
  await shotArrived("camera-b.jpg", "photo-b");
  expect(sent).toEqual(["photo-a", "photo-b"]);
  await shotArrived("camera-b.jpg", "photo-b");
  expect(sent).toHaveLength(2);
  const asked = vi.fn(async () => new Response("{}", { status: 400 }));
  vi.stubGlobal("fetch", asked);
  noteShot("camera-c.jpg", shot(meta));
  await shotArrived("camera-c.jpg", "photo-c");
  await shotArrived("camera-c.jpg", "photo-c");
  expect(asked).toHaveBeenCalledTimes(1);
});

it("adds how sharp the photo is, whenever that is known", async () => {
  const sent: { id: string; soft: boolean | null }[] = [];
  let answer = () => {};
  let slow = false;
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const { id, soft } = JSON.parse(String(init.body));
    if (slow) await new Promise<void>((r) => { answer = r; });
    sent.push({ id, soft });
    return new Response("{}");
  });
  const soft = { soft: true, norm: 0.012345, dir: 0.3, luma: 120.04 };
  // Before the photo has arrived: one record, whole
  noteShot("s1.jpg", shot(meta));
  await noteSharp("s1.jpg", soft);
  expect(sent).toEqual([]);
  await shotArrived("s1.jpg", "one");
  expect(sent).toEqual([{ id: "one", soft: true }]);
  expect(useShots.getState().shots.one).toMatchObject({ soft: true, sharp_norm: 0.0123, sharp_dir: 0.3, sharp_light: 120, measured_cm: 33.4 });
  // After its record went: sent again, with everything else still in it
  noteShot("s2.jpg", shot(meta, 20));
  await shotArrived("s2.jpg", "two");
  await noteSharp("s2.jpg", { ...soft, soft: false });
  expect(sent.slice(1)).toEqual([{ id: "two", soft: null }, { id: "two", soft: false }]);
  expect(useShots.getState().shots.two).toMatchObject({ soft: false, manual_cm: 20 });
  // While it's on its way: the newer one goes last
  slow = true;
  noteShot("s3.jpg", shot(meta));
  const first = shotArrived("s3.jpg", "three");
  await vi.waitFor(() => { answer(); expect(sent.at(-1)?.id).toBe("two"); });
  const second = noteSharp("s3.jpg", soft);
  slow = false;
  answer();
  await Promise.all([first, second]);
  expect(sent.slice(3)).toEqual([{ id: "three", soft: null }, { id: "three", soft: true }]);
  // Nothing left to send, and a photo from elsewhere changes nothing
  await noteSharp("other.jpg", soft);
  expect(sent).toHaveLength(5);
});

it("a retaken photo gets the new photo's record, and Undo brings the old one back", async () => {
  const sent: { id: string; measured_cm: number | null; source: string }[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const { id, measured_cm, source } = JSON.parse(String(init.body));
    sent.push({ id, measured_cm, source });
    return new Response("{}");
  });
  useShots.setState({ trial: true });
  const size = { width: 4330, height: 5773 };
  noteShot("r1.jpg", shot(meta));
  await shotArrived("r1.jpg", "r");
  noteShot("r2.jpg", shot({ ...meta, distanceM: 0.25 }));
  await shotReplaced("r2.jpg", "r", size);
  expect(sent.at(-1)).toEqual({ id: "r", measured_cm: 25, source: "measured" });
  await noteSharp("r2.jpg", { soft: true, norm: 0.01, dir: 0.1, luma: 90 });
  expect(useShots.getState().shots.r).toMatchObject({ measured_cm: 25, soft: true });
  await shotBack("r", size);
  expect(sent.at(-1)).toEqual({ id: "r", measured_cm: 33.4, source: "measured" });
  // One from the iPhone's own camera (the editor's Retake) or the library says nothing about a distance; nor does an Undo after the app was closed
  await shotReplaced("library.jpg", "r", size);
  expect(sent.at(-1)).toEqual({ id: "r", measured_cm: null, source: "none" });
  await shotBack("r", size);
  expect(sent.at(-1)?.measured_cm).toBe(33.4);
  await shotBack("r", size);
  expect(sent.at(-1)).toEqual({ id: "r", measured_cm: null, source: "none" });
  // A photo that never had a record gets none
  const n = sent.length;
  await shotReplaced("library.jpg", "plain", size);
  await shotBack("plain", size);
  expect(sent).toHaveLength(n);
});

it("keeps everything when the cutout's contact and the sharpness come in any order", async () => {
  let last: Record<string, unknown> = {};
  let up = true;
  const count = vi.fn(async (_: string, init: RequestInit) => {
    if (!up) throw new TypeError("offline");
    last = JSON.parse(String(init.body));
    return new Response("{}");
  });
  vi.stubGlobal("fetch", count);
  const sharp = { soft: false, norm: 0.1, dir: 0.4, luma: 120 };
  noteShot("k.jpg", shot(meta));
  await shotArrived("k.jpg", "k");
  noteContact("k", 0.327);
  await noteSharp("k.jpg", sharp);
  expect(last).toMatchObject({ id: "k", edge_contact: 0.327, soft: false, measured_cm: 33.4 });
  // Both while there's no connection, then all at once
  up = false;
  noteShot("m.jpg", shot(meta));
  await shotArrived("m.jpg", "m");
  noteContact("m", 0.05);
  await noteSharp("m.jpg", sharp);
  up = true;
  await noteSharp("m.jpg", sharp);
  expect(last).toMatchObject({ id: "m", edge_contact: 0.05, soft: false });
  expect(JSON.parse(store.get("studio.trialShots")!)).toEqual({});
  // The same again, none measured, an older server, or no record: nothing is sent
  const n = count.mock.calls.length;
  noteContact("m", 0.05);
  noteContact("m", null);
  noteContact("m", undefined);
  noteContact("not from this camera", 0.5);
  await Promise.resolve();
  expect(count).toHaveBeenCalledTimes(n);
});

it("a record the server hasn't taken yet isn't lost to its older one when the app loads them", async () => {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  const old = shot(meta), sent: Record<string, unknown>[] = [];
  let up = false;
  vi.stubGlobal("fetch", async (_: string, init?: RequestInit) => {
    if (!init) return new Response(JSON.stringify({ shots: { w: old } }));
    if (!up) return new Response("", { status: 500 });
    sent.push(JSON.parse(String(init.body)));
    return new Response("{}");
  });
  noteShot("w.jpg", old);
  await shotArrived("w.jpg", "w");
  await noteSharp("w.jpg", { soft: true, norm: 0.01, dir: 0.1, luma: 90 });
  await loadShots();
  expect(useShots.getState().shots.w).toMatchObject({ soft: true });
  up = true;
  await loadShots();
  expect(sent.at(-1)).toMatchObject({ id: "w", soft: true });
});

it("a photo's sharpness that comes after its retake or after Undo doesn't go to the other photo", async () => {
  vi.stubGlobal("fetch", async () => new Response("{}"));
  useShots.setState({ trial: true });
  const size = { width: 4330, height: 5773 }, late = { soft: true, norm: 0.01, dir: 0.1, luma: 90 };
  noteShot("l1.jpg", shot(meta));
  await shotArrived("l1.jpg", "l");
  noteShot("l2.jpg", shot({ ...meta, distanceM: 0.25 }));
  await shotReplaced("l2.jpg", "l", size);
  await noteSharp("l1.jpg", late);
  expect(useShots.getState().shots.l).toMatchObject({ measured_cm: 25, soft: null });
  await shotBack("l", size);
  await noteSharp("l2.jpg", late);
  expect(useShots.getState().shots.l).toMatchObject({ measured_cm: 33.4, soft: null });
});
