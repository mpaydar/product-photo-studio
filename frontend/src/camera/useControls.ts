import { useEffect, useRef, useState } from "react";
import { confirm, mainBack, readControls, type CameraControls, type ControlTrack, type Lens } from "./capabilities";
import { lockConstraints, tapConstraints, unlockConstraints, type Point } from "./controls";

/**
 * The live camera's controls (6b): read once the track is live, focus set to continuous where it can be, and the
 * seller's tap, lock and exposure applied. Every call is error-tolerant: a camera that refuses just stays as it is.
 */
export function useControls(track: MediaStreamTrack | undefined) {
  const [controls, setControls] = useState<CameraControls>();
  const [locked, setLocked] = useState(false);
  const [ev, setEvState] = useState(0);
  const sent = useRef<number | undefined>(undefined);
  useEffect(() => {
    setControls(undefined);
    setLocked(false);
    setEvState(0);
    sent.current = undefined;
    if (!track) return;
    let over = false;
    const t = track as unknown as ControlTrack;
    void readControls(t).then(async (c) => {
      if (over) return;
      // A phone left on fixed focus blurs every close-up: keep it finding focus by itself
      if (c.focus.modes.includes("continuous") && t.getSettings().focusMode !== "continuous") await confirm(t, "focusMode", "continuous");
      const now = t.getSettings().exposureCompensation;
      if (!over && typeof now === "number") setEvState(now);
      if (!over) setControls(c);
    });
    return () => { over = true; };
  }, [track]);

  const apply = (advanced: Record<string, unknown> | undefined) =>
    advanced && track ? track.applyConstraints({ advanced: [advanced] } as MediaTrackConstraints).catch(() => undefined) : Promise.resolve();

  /** Focus and expose at a point; a new point unlocks and starts the exposure from 0, as a phone's camera does. */
  const tap = async (p: Point) => {
    if (!controls) return;
    if (locked) await apply(unlockConstraints(controls));
    setLocked(false);
    await apply(tapConstraints(controls, p));
    if (controls.exposure.compensation && ev !== 0) setEv(0);
  };

  /** Focus and expose at a point, then hold them there. */
  const lock = async (p: Point) => {
    if (!controls || !track) return;
    await apply(tapConstraints(controls, p));
    // A moment for focus and exposure to settle on the point before they're held
    await new Promise((r) => setTimeout(r, 400));
    await apply(lockConstraints(controls, track.getSettings() as unknown as Record<string, unknown>));
    setLocked(true);
  };

  const unlock = async () => {
    if (!controls) return;
    await apply(unlockConstraints(controls));
    setLocked(false);
  };

  /** The exposure compensation, live (EV); only sent when it changed. */
  const setEv = (v: number) => {
    setEvState(v);
    if (!controls?.exposure.compensation || sent.current === v) return;
    sent.current = v;
    void apply({ exposureCompensation: v });
  };

  return { controls, locked, ev, tap, lock, unlock, setEv };
}

/**
 * The main back lens for this phone, when it isn't the one in use and the phone has more than one back lens; else
 * undefined. Labels come only after the camera is allowed, so it's asked once the camera is live.
 */
export async function lensToPin(track: MediaStreamTrack): Promise<string | undefined> {
  try {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const lenses: Lens[] = devices.map((d) => {
      let facing: string | undefined;
      try {
        const f = (d as unknown as { getCapabilities?: () => { facingMode?: string[] } }).getCapabilities?.().facingMode;
        facing = Array.isArray(f) ? f[0] : undefined;
      } catch {
        facing = undefined;
      }
      return { deviceId: d.deviceId, label: d.label, facing };
    });
    const back = lenses.filter((l) => l.facing === "environment" || /\bback\b|rear|environment/i.test(l.label));
    const main = mainBack(lenses);
    const now = track.getSettings().deviceId;
    return main && back.length > 1 && main.deviceId && main.deviceId !== now ? main.deviceId : undefined;
  } catch {
    return undefined;
  }
}
