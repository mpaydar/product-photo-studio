import { create } from "zustand";
import { inApp } from "../../lib/inApp";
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
  /** By LiDAR, to the middle of the picture. */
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
}

const round = (n: number | undefined, digits: number) => (n === undefined || !Number.isFinite(n) ? null : Number(n.toFixed(digits)));
const cm = (m: number | undefined) => round(m === undefined ? undefined : m * 100, 1);

/** The distance that counts, and where it's from: LiDAR's where it has one, else the one picked by hand. */
export const distanceOf = (measured: number | null, manual: number | null): Pick<Shot, "source" | "distance_cm"> => ({
  source: measured !== null ? "measured" : manual !== null ? "manual" : "none", distance_cm: measured ?? manual,
});

/** `byHand`: what the seller had picked at the shutter, in cm. */
export function shotOf({ meta, width, height }: Pick<Captured, "meta" | "width" | "height">, byHand: number | undefined, at: Date): Shot {
  const measured = cm(meta.distanceM), manual = byHand ?? null;
  return {
    taken_at: at.toISOString(), ...distanceOf(measured, manual), manual_cm: manual, measured_cm: measured, lidar_on: !!meta.lidar,
    zoom: round(meta.zoom, 2), zoom_native: meta.zoomNative ?? null, lens: meta.lensKind ?? null, focus_position: round(meta.focusPosition, 3), focusing: !!meta.focusing,
    closest_focus_cm: cm(meta.minFocusM), width, height,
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

/** The photo has arrived under this id. */
export function shotArrived(name: string, id: string): Promise<void> {
  const w = waiting();
  if (!w[name]) return Promise.resolve();
  keep({ ...w, [name]: { ...w[name], id } });
  know({ [id]: w[name].shot });
  return sendShots();
}

async function sendShots() {
  for (const [name, { id, shot }] of Object.entries(waiting())) {
    if (!id) continue;
    try {
      const r = await fetch("/trial/shots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...shot }) });
      if (!r.ok && r.status !== 400) continue; // refused for good: not sent again
    } catch {
      return; // no connection: with the next photo, or when the app opens
    }
    const { [name]: _sent, ...rest } = waiting();
    keep(rest);
  }
}

/** When the app or the camera opens: what's still to send, then what the server knows. */
export async function loadShots() {
  if (!inApp()) return;
  await sendShots();
  try {
    const r = await fetch("/trial/shots");
    if (!r.ok) return;
    know(((await r.json()) as { shots: Record<string, Shot> }).shots);
    useShots.setState({ trial: true });
  } catch {
    // the photos show without their labels
  }
}
