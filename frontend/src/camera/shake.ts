import { useEffect, useRef, useState } from "react";
import type { CamTest } from "./camtest";
import type { CheckAnswer } from "./checks";

/**
 * Shake, from the phone's own gyroscope: how fast it turns (DeviceMotionEvent.rotationRate, degrees a second),
 * averaged over the last WINDOW_MS. It sees what one frame can't: a diagonal or mild shake, before it blurs.
 * At 1/60 s and a phone camera's ~70° view, 25°/s smears about 7.6 px at 1280 px (25/60° × 1280/70 px per °),
 * a little under the ~10 px where Accuracy saw cutouts start to suffer; on and off limits apart, so a hand near
 * the line doesn't flicker the tip.
 */
export const SHAKE = { windowMs: 300, on: 25, off: 12, silentMs: 500 };

export interface Turn { at: number; rate: number }

/** Shaking or not, from the readings in the window (and whether it was shaking: the limits differ). */
export function shakingOf(turns: readonly Turn[], now: number, was: boolean): boolean {
  const recent = turns.filter((t) => now - t.at <= SHAKE.windowMs);
  if (recent.length === 0) return false;
  const mean = recent.reduce((s, t) => s + t.rate, 0) / recent.length;
  return was ? mean > SHAKE.off : mean > SHAKE.on;
}

/** How fast the phone turns, degrees a second, from one reading; undefined when it has no gyroscope. */
export function rateOf(r: { alpha: number | null; beta: number | null; gamma: number | null } | null | undefined): number | undefined {
  if (!r || r.alpha === null || r.beta === null || r.gamma === null) return undefined;
  return Math.hypot(r.alpha, r.beta, r.gamma);
}

/**
 * Live: true while the phone shakes, false while it's steady, undefined with no gyroscope (a computer). It listens
 * at once; on an iPhone the readings start after the level's tap allows motion (useLevel asks for both). A test's
 * camshake wins. When the readings stop (the tab hidden, the sensor gone) for SHAKE.silentMs, or the tab is hidden or
 * shown again, it starts afresh as steady, so an old shake never leaves "Hold still" up.
 */
export function useShake(test: CamTest): { shaking?: boolean; atShutter: () => Shutter | undefined } {
  const [shaking, setShaking] = useState<boolean | undefined>(test.shake);
  const kept = useRef<Turn[]>([]);
  useEffect(() => {
    if (test.shake !== undefined || typeof window === "undefined") return;
    let was = false;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      clearTimeout(quiet);
      kept.current = [];
      was = false;
      setShaking((s) => (s === undefined ? s : false));
    };
    const on = (e: DeviceMotionEvent) => {
      const rate = rateOf(e.rotationRate);
      if (rate === undefined) return;
      const now = performance.now();
      // A second kept, for the shutter's log; the window for the check
      kept.current = kept.current.filter((t) => now - t.at <= KEEP_MS);
      kept.current.push({ at: now, rate });
      const turns = kept.current.filter((t) => now - t.at <= SHAKE.windowMs);
      was = shakingOf(turns, now, was);
      setShaking((s) => (s === was ? s : was));
      clearTimeout(quiet);
      quiet = setTimeout(reset, SHAKE.silentMs);
    };
    window.addEventListener("devicemotion", on);
    document.addEventListener("visibilitychange", reset);
    return () => {
      clearTimeout(quiet);
      window.removeEventListener("devicemotion", on);
      document.removeEventListener("visibilitychange", reset);
    };
  }, [test.shake]);
  const atShutter = () => shutterOf(kept.current, performance.now());
  return { shaking: test.shake ?? shaking, atShutter };
}

const KEEP_MS = 1000;

/** At the shutter: the 300 ms mean and the last second's peak, degrees a second. For tuning on real phones. */
export interface Shutter { mean: number; peak: number }

export function shutterOf(turns: readonly Turn[], now: number): Shutter | undefined {
  const second = turns.filter((t) => now - t.at <= KEEP_MS);
  if (second.length === 0) return undefined;
  const recent = second.filter((t) => now - t.at <= SHAKE.windowMs);
  const mean = recent.length ? recent.reduce((s, t) => s + t.rate, 0) / recent.length : 0;
  return { mean: Math.round(mean * 10) / 10, peak: Math.round(Math.max(...second.map((t) => t.rate)) * 10) / 10 };
}

/**
 * The gyroscope's shake counts only when the frame isn't clearly sharp: the limits are from the blur maths, not
 * yet a real phone, and a loud "Hold still" on a crisp frame would be worse than a miss (supervisor). A forced
 * test state says nothing about the frame, so it counts there.
 */
export const shakeCounts = (shaking: boolean | undefined, blur: CheckAnswer | undefined) => !!shaking && !blur?.crisp;
