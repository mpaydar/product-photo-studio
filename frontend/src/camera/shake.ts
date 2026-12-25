import { useEffect, useState } from "react";
import type { CamTest } from "./camtest";

/**
 * Shake, from the phone's own gyroscope: how fast it turns (DeviceMotionEvent.rotationRate, degrees a second),
 * averaged over the last WINDOW_MS. It sees what one frame can't: a diagonal or mild shake, before it blurs.
 * At 1/60 s and a phone camera's ~70° view, 25°/s smears about 10 px at 1280 px, where Accuracy saw cutouts
 * start to suffer; on and off limits apart, so a hand near the line doesn't flicker the tip.
 */
export const SHAKE = { windowMs: 300, on: 25, off: 12 };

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
 * camshake wins.
 */
export function useShake(test: CamTest): boolean | undefined {
  const [shaking, setShaking] = useState<boolean | undefined>(test.shake);
  useEffect(() => {
    if (test.shake !== undefined || typeof window === "undefined") return;
    let turns: Turn[] = [];
    let was = false;
    const on = (e: DeviceMotionEvent) => {
      const rate = rateOf(e.rotationRate);
      if (rate === undefined) return;
      const now = performance.now();
      turns = turns.filter((t) => now - t.at <= SHAKE.windowMs);
      turns.push({ at: now, rate });
      was = shakingOf(turns, now, was);
      setShaking((s) => (s === was ? s : was));
    };
    window.addEventListener("devicemotion", on);
    return () => window.removeEventListener("devicemotion", on);
  }, [test.shake]);
  return test.shake ?? shaking;
}
