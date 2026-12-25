import { useEffect, useState } from "react";
import type { CameraControls } from "./capabilities";
import type { Point } from "./controls";
import type { CameraSource } from "./source";

/**
 * The live camera's controls (6b), from whichever source the camera has (the browser's, or the phone's own): read
 * once it runs (`running` changes with each new start), and the seller's tap, lock and exposure sent to it.
 */
export function useControls(source: CameraSource, running: number | undefined) {
  const [controls, setControls] = useState<CameraControls>();
  const [locked, setLocked] = useState(false);
  const [ev, setEvState] = useState(0);
  useEffect(() => {
    setControls(undefined);
    setLocked(false);
    setEvState(0);
    if (running === undefined) return;
    let over = false;
    void source.capabilities().then((c) => {
      if (over) return;
      const now = (source as { exposureBias?: () => number }).exposureBias?.();
      if (typeof now === "number") setEvState(now);
      setControls(c);
    });
    return () => { over = true; };
  }, [source, running]);

  /** Focus and expose at a point; a new point unlocks and starts the exposure from 0, as a phone's camera does. */
  const tap = async (p: Point) => {
    if (!controls) return;
    setLocked(false);
    await source.setFocusExposurePoint(p);
    if (controls.exposure.compensation && ev !== 0) setEv(0);
  };

  /** Focus and expose at a point, then hold them there. */
  const lock = async (p: Point) => {
    if (!controls) return;
    await source.setFocusExposurePoint(p);
    // A moment for focus and exposure to settle on the point before they're held
    await new Promise((r) => setTimeout(r, 400));
    const f = await source.setLock("focus", true);
    const e = await source.setLock("exposure", true);
    if (f || e) setLocked(true);
  };

  const unlock = async () => {
    await source.setLock("focus", false);
    await source.setLock("exposure", false);
    setLocked(false);
  };

  /** The exposure compensation, live (EV). */
  const setEv = (v: number) => {
    setEvState(v);
    if (controls?.exposure.compensation) void source.setExposureBias(v);
  };

  return { controls, locked, ev, tap, lock, unlock, setEv };
}
