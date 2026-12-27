import { create } from "zustand";
import { inApp } from "../../lib/inApp";
import type { Tilt } from "../level";
import type { FrameFit } from "../iphone/frameFit";
import type { Released } from "../shutter";
import type { Captured } from "../source";

/**
 * How each photo of the iPhone trial was taken, for finding the distance that gives clean edges. Kept by the trial's
 * server per photo id, next to its data: never in the photo, its name or a saved file, and nothing about the place.
 */
export interface Shot {
  taken_at: string;
  /** Where distance_cm comes from. Measured wins over picked by hand; both values are kept apart below. */
  source: "manual" | "measured" | "none";
  distance_cm: number | null;
  manual_cm: number | null;
  /** By LiDAR, to what's in the box, when sure; in records before the depth map, to the middle of the picture. */
  measured_cm: number | null;
  lidar_on: boolean;
  zoom: number | null;
  /** Real detail at this zoom; false is a digital crop. */
  zoom_native: boolean | null;
  lens: string | null;
  /** 0 (the lens's closest) to 1: not a distance. */
  focus_position: number | null;
  focusing: boolean;
  closest_focus_cm: number | null;
  width: number;
  height: number;
  /** What the camera chose, and the seller's exposure bias (EV, may be below 0): the server's copy of the photo has no EXIF. */
  iso: number | null;
  exposure_ms: number | null;
  exposure_bias: number | null;
  /** How far the metered light was from the exposure aimed for (EV), and where it was metered: 0 to 1 of the sensor. */
  exposure_offset: number | null;
  meter_x: number | null;
  meter_y: number | null;
  /** The phone's light; null where the camera doesn't say. */
  light_on: boolean | null;
  /** The white balance's gains. */
  white_red: number | null;
  white_green: number | null;
  white_blue: number | null;
  /** The blur check on a small copy of the saved photo, a moment later: its word, and what it read (shotChecks.ts Look). */
  soft: boolean | null;
  sharp_norm: number | null;
  sharp_dir: number | null;
  sharp_light: number | null;
  /** The server's, from the first cutout: how much of one side of the photo the item touches, 0 to 1. */
  edge_contact: number | null;
  /** The depth map sent with the photo: with it or from the live picture, its size, age, how much was measured (0 to 1); or why there's none. */
  depth: "photo" | "stream" | null;
  depth_width: number | null;
  depth_height: number | null;
  depth_age_ms: number | null;
  depth_measured: number | null;
  no_depth: string | null;
  /** As the camera's level read it at the shutter, in degrees: how the horizon leans (+ clockwise; 0 looking down), and how far below it the camera points. */
  level_deg: number | null;
  angle_deg: number | null;
  /** What let the photo go where one angle is a must (glass.ts): it was right, or the seller took it anyway. Null: no such must, or no reading. */
  released: Released | null;
  /** From the shutter to the photo: whether the map makes it slower. */
  photo_ms: number | null;
  /** How the camera's picture and the screen were turned at the shutter, in degrees, and whether they fit: if not, the photo lies on its side. */
  camera_turn: number | null;
  screen_turn: number | null;
  turn_fits: boolean | null;
  /** Where the preview was in the saved photo (frameFit.ts), so whether the box on the screen is the box in the photo. */
  frame_dx: number | null;
  frame_dy: number | null;
  frame_scale: number | null;
  frame_match: number | null;
}

/** What the blur check read on the saved photo; `soft` is its own answer. */
export interface Sharpness { soft: boolean; norm: number; dir: number; luma: number }

const round = (n: number | undefined, digits: number) => (n === undefined || !Number.isFinite(n) ? null : Number(n.toFixed(digits)));
const cm = (m: number | undefined) => round(m === undefined ? undefined : m * 100, 1);

/** Into 0 to 359. */
const whole = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

/** The distance that counts, and where it's from: LiDAR's where it has one, else the one picked by hand. */
export const distanceOf = (measured: number | null, manual: number | null): Pick<Shot, "source" | "distance_cm"> => ({
  source: measured !== null ? "measured" : manual !== null ? "manual" : "none", distance_cm: measured ?? manual,
});

/** `byHand`: what the seller had picked at the shutter, in cm. `tilt`: the level's then; none without the phone's motion. `screen`: its angle then. */
export function shotOf({ meta, width, height }: Pick<Captured, "meta" | "width" | "height">, byHand: number | undefined, at: Date, tilt?: Tilt, screen?: number, released?: Released): Shot {
  const camera = meta.turned === undefined ? null : whole(meta.turned), shown = screen === undefined ? null : whole(screen);
  const measured = cm(meta.distanceM), manual = byHand ?? null;
  return {
    taken_at: at.toISOString(), ...distanceOf(measured, manual), manual_cm: manual, measured_cm: measured, lidar_on: !!meta.lidar,
    zoom: round(meta.zoom, 2), zoom_native: meta.zoomNative ?? null, lens: meta.lensKind ?? null, focus_position: round(meta.focusPosition, 3), focusing: !!meta.focusing,
    closest_focus_cm: cm(meta.minFocusM), width, height,
    iso: round(meta.iso, 0), exposure_ms: round(meta.exposureTime, 3), exposure_bias: round(meta.exposureBias, 2),
    exposure_offset: round(meta.exposureOffset, 2), meter_x: round(meta.meterPoint?.x, 3), meter_y: round(meta.meterPoint?.y, 3),
    light_on: meta.torch ?? null, white_red: round(meta.whiteGains?.[0], 3), white_green: round(meta.whiteGains?.[1], 3), white_blue: round(meta.whiteGains?.[2], 3),
    soft: null, sharp_norm: null, sharp_dir: null, sharp_light: null, edge_contact: null,
    depth: meta.depth?.from ?? null, depth_width: meta.depth?.width ?? null, depth_height: meta.depth?.height ?? null, depth_age_ms: round(meta.depth?.ageMs, 0),
    depth_measured: round(meta.depth?.measured, 3), no_depth: meta.noDepth ?? null, photo_ms: round(meta.tookMs, 0),
    // Upright is 90 and 0; the screen's angle goes the other way round
    camera_turn: camera, screen_turn: shown, turn_fits: camera === null || shown === null ? null : whole(camera + shown) === 90,
    level_deg: round(tilt?.roll, 1), angle_deg: round(tilt?.pitch, 1), released: released ?? null,
    frame_dx: null, frame_dy: null, frame_scale: null, frame_match: null,
  };
}

/** "32 cm measured · 2x", "30 cm by hand · 1x", "distance not measured · 1x". */
export function shotText(s: Pick<Shot, "source" | "distance_cm" | "zoom">): string {
  const distance = s.source === "none" || s.distance_cm === null ? "distance not measured" : `${Math.round(s.distance_cm)} cm ${s.source === "manual" ? "by hand" : "measured"}`;
  return s.zoom === null ? distance : `${distance} · ${Number(s.zoom.toFixed(1))}x`;
}

/** The hand-picked distances, in cm. One counts for the next photo only: it stayed set once, and four photos carried it wrongly. */
export const BY_HAND = [15, 20, 30, 40, 60, 100];
export const useByHand = create<{ cm?: number }>(() => ({}));
export const pickByHand = (cm: number | undefined) => useByHand.setState({ cm });
/** At the shutter: the distance picked for this photo. `used` clears it once the photo is there, unless another was picked since; a photo that failed keeps it. */
export function takeByHand() {
  const { cm } = useByHand.getState();
  return { cm, used: () => { if (useByHand.getState().cm === cm) pickByHand(undefined); } };
}

/** Until the server has a photo's id and its record: on this phone, by the photo's file name (its time, unique). */
const WAITING = "studio.trialShots";
type Waiting = Record<string, { shot: Shot; id?: string }>;
const waiting = (): Waiting => {
  try {
    return JSON.parse(localStorage.getItem(WAITING) ?? "{}") as Waiting;
  } catch {
    return {};
  }
};
const keep = (w: Waiting) => {
  try {
    localStorage.setItem(WAITING, JSON.stringify(Object.fromEntries(Object.entries(w).slice(-100))));
  } catch {
    // no room: the photo itself matters more
  }
};

/** `trial`: the server keeps records, so this is the trial. Without it nothing of the distance test shows or runs. */
export const useShots = create<{ shots: Record<string, Shot>; trial: boolean }>(() => ({ shots: {}, trial: false }));
const know = (more: Record<string, Shot>) => useShots.setState((s) => ({ shots: { ...s.shots, ...more } }));

export const noteShot = (name: string, shot: Shot) => keep({ ...waiting(), [name]: { shot } });

/** The ids of photos that have arrived, while the app is open: how sharp one is may be known only after its record went. */
const arrived = new Map<string, string>();

/** How sharp the saved photo is, and how it fits what the screen showed, into its record: before the photo has arrived or after. */
export function noteSharp(name: string, s: Sharpness, fit?: FrameFit): Promise<void> {
  const w = waiting(), id = w[name]?.id ?? arrived.get(name), shot = (id ? useShots.getState().shots[id] : undefined) ?? w[name]?.shot;
  if (!shot) return Promise.resolve();
  const more: Shot = { ...shot, soft: s.soft, sharp_norm: round(s.norm, 4), sharp_dir: round(s.dir, 4), sharp_light: round(s.luma, 1),
    frame_dx: round(fit?.dx, 4), frame_dy: round(fit?.dy, 4), frame_scale: round(fit?.scale, 4), frame_match: round(fit?.match, 3) };
  keep({ ...w, [name]: { shot: more, id } });
  if (!id) return Promise.resolve();
  know({ [id]: more });
  return sendShots();
}

/** The photo has arrived under this id. */
export function shotArrived(name: string, id: string): Promise<void> {
  const w = waiting();
  if (!w[name]) return Promise.resolve();
  arrived.set(name, id);
  keep({ ...w, [name]: { ...w[name], id } });
  know({ [id]: w[name].shot });
  return sendShots();
}

/** The records of photos that were retaken, while the app is open: Undo brings the photo back, and this with it. */
const before = new Map<string, Shot>();
const put = (name: string, id: string, shot: Shot) => {
  // The newest last and alone: sent again after a restart, an older one must not come after it
  keep({ ...Object.fromEntries(Object.entries(waiting()).filter(([, w]) => w.id !== id)), [name]: { shot, id } });
  know({ [id]: shot });
  return sendShots();
};
/** Comes with the photo's cutout, each time the server's list is read. */
export function noteContact(id: string, contact: number | null | undefined) {
  const shot = useShots.getState().shots[id];
  // Not from this camera, not the trial, or an older server: nothing to note
  if (shot && typeof contact === "number" && shot.edge_contact !== contact) void put(`contact ${id}`, id, { ...shot, edge_contact: contact });
}

/** For a photo that isn't from this camera (the editor's Retake opens the iPhone's own), or whose record is gone: nothing known, rather than another photo's values. */
const unknown = (size: { width: number; height: number }) => shotOf({ meta: { source: "native" }, ...size }, undefined, new Date());

/** What was still to come for the photo there until now (its sharpness, its record) is not the next one's. */
const forget = (id: string) => {
  for (const [name, of] of arrived) if (of === id) arrived.delete(name);
  keep(Object.fromEntries(Object.entries(waiting()).filter(([, w]) => w.id !== id)));
};

/** A new photo took this one's place, under the same id. */
export function shotReplaced(name: string, id: string, size: { width: number; height: number }): Promise<void> {
  const { shots, trial } = useShots.getState();
  if (shots[id]) before.set(id, shots[id]);
  else before.delete(id);
  forget(id);
  if (waiting()[name]) return shotArrived(name, id);
  return trial && shots[id] ? put(`replaced ${id}`, id, unknown(size)) : Promise.resolve();
}

/** The earlier photo is back. */
export function shotBack(id: string, size: { width: number; height: number }): Promise<void> {
  const { shots, trial } = useShots.getState(), old = before.get(id);
  before.delete(id);
  forget(id);
  return trial && shots[id] ? put(`back ${id}`, id, old ?? unknown(size)) : Promise.resolve();
}

/** One round after another: a record never overtakes a newer one of the same photo. */
let sending = Promise.resolve();
const sendShots = () => (sending = sending.then(sendAll));

async function sendAll() {
  for (const [name, { id, shot }] of Object.entries(waiting())) {
    if (!id) continue;
    // Sharpness and contact come at their own times: what's sent is always all that is known by now
    const now = () => useShots.getState().shots[id] ?? shot, all = now();
    try {
      const r = await fetch("/trial/shots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...all }) });
      if (!r.ok && r.status !== 400) continue; // refused for good: not sent again
    } catch {
      return; // no connection: with the next photo, or when the app opens
    }
    const { [name]: _sent, ...rest } = waiting();
    // More came while this was on its way: the next round sends it again
    if (now() === all) keep(rest);
  }
}

/** When the app or the camera opens: what's still to send, then what the server knows. */
export async function loadShots() {
  if (!inApp()) return;
  await sendShots();
  try {
    const r = await fetch("/trial/shots");
    if (!r.ok) return;
    const { shots } = (await r.json()) as { shots: Record<string, Shot> };
    // What the server hasn't taken yet is newer than what it knows
    know({ ...shots, ...Object.fromEntries(Object.values(waiting()).flatMap(({ id, shot }) => (id ? [[id, shot]] : []))) });
    useShots.setState({ trial: true });
  } catch {
    // the photos show without their labels
  }
}
