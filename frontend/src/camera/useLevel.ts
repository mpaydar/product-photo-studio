import { useEffect, useState } from "react";
import type { CamTest } from "./camtest";
import { tiltOf, type Tilt } from "./level";

type Asking = { requestPermission?: () => Promise<"granted" | "denied"> };

/**
 * The phone's tilt, live. iPhones ask first, and only after a tap: `ask` is set until then. A computer (no
 * orientation) gives no tilt, so no level is shown. A test's fixed tilt (camtest) wins.
 */
export function useLevel(test: CamTest): { tilt?: Tilt; ask?: () => void } {
  const [tilt, setTilt] = useState<Tilt | undefined>(test.tilt);
  const needs = typeof DeviceOrientationEvent !== "undefined" && typeof (DeviceOrientationEvent as unknown as Asking).requestPermission === "function";
  const [allowed, setAllowed] = useState(!needs);
  useEffect(() => {
    if (test.tilt || !allowed || typeof window === "undefined") return;
    let last = 0;
    // Smoothed on the roll's sine and cosine, so it never jumps going round ±180°
    let sm: { s: number; c: number; p: number } | undefined;
    const on = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      const now = performance.now();
      if (now - last < 66) return; // about 15 a second is plenty for a level
      last = now;
      const t = tiltOf(e.beta, e.gamma, screen.orientation?.angle ?? 0);
      const r = (t.roll * Math.PI) / 180;
      const a = 0.35;
      sm = sm ? { s: sm.s + a * (Math.sin(r) - sm.s), c: sm.c + a * (Math.cos(r) - sm.c), p: sm.p + a * (t.pitch - sm.p) } : { s: Math.sin(r), c: Math.cos(r), p: t.pitch };
      setTilt({ pitch: Math.round(sm.p * 10) / 10, roll: Math.round((Math.atan2(sm.s, sm.c) * 1800) / Math.PI) / 10 });
    };
    window.addEventListener("deviceorientation", on);
    return () => window.removeEventListener("deviceorientation", on);
  }, [allowed, test.tilt]);
  const ask = needs && !allowed && !test.tilt
    ? () => { void (DeviceOrientationEvent as unknown as Asking).requestPermission!().then((r) => setAllowed(r === "granted")).catch(() => undefined); }
    : undefined;
  return { tilt: test.tilt ?? tilt, ask };
}
