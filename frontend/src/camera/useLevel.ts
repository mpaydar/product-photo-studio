import { useEffect, useState } from "react";
import type { CamTest } from "./camtest";
import { screenAngle, tiltOf, type Tilt } from "./level";

type Asking = { requestPermission?: () => Promise<"granted" | "denied"> };

/**
 * The phone's tilt, live. It listens at once: most browsers just send it (Android, Chrome on a computer). Only if
 * nothing comes within a second and the browser can ask (an iPhone, after a tap) is `ask` set. A computer with no
 * sensor gives no tilt, so no level is shown. A test's fixed tilt (camtest) wins.
 */
export function useLevel(test: CamTest): { tilt?: Tilt; ask?: () => void; denied: boolean } {
  const [tilt, setTilt] = useState<Tilt | undefined>(test.tilt);
  // Only a phone or tablet is worth asking: a computer's browser may be able to ask but has nothing to tell
  const can = typeof DeviceOrientationEvent !== "undefined" && typeof (DeviceOrientationEvent as unknown as Asking).requestPermission === "function"
    && !!globalThis.matchMedia?.("(pointer: coarse)").matches;
  const [silent, setSilent] = useState(false);
  const [asked, setAsked] = useState(false);
  // The seller said no to motion on an iPhone: the level can't show, and iOS won't ask again until Safari reopens
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    if (test.tilt || tilt || !can || asked) return;
    const t = setTimeout(() => setSilent(true), 1000);
    return () => clearTimeout(t);
  }, [test.tilt, tilt, can, asked]);
  useEffect(() => {
    if (test.tilt || typeof window === "undefined") return;
    // Smoothed on the roll's sine and cosine, so it never jumps going round ±180°; only while readings come
    // quickly (a phone sends dozens a second): after a pause the new reading is taken as it is, never left part-way
    let last = 0;
    let sm: { s: number; c: number; p: number } | undefined;
    const on = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      const now = performance.now();
      const quick = now - last < 200;
      last = now;
      const t = tiltOf(e.beta, e.gamma, screenAngle());
      const r = (t.roll * Math.PI) / 180;
      const a = 0.35;
      sm = sm && quick ? { s: sm.s + a * (Math.sin(r) - sm.s), c: sm.c + a * (Math.cos(r) - sm.c), p: sm.p + a * (t.pitch - sm.p) } : { s: Math.sin(r), c: Math.cos(r), p: t.pitch };
      const next = { pitch: Math.round(sm.p * 10) / 10, roll: Math.round((Math.atan2(sm.s, sm.c) * 1800) / Math.PI) / 10 };
      // The screen draws again only when the reading moved (a still phone sends the same numbers)
      setTilt((was) => (was && was.pitch === next.pitch && was.roll === next.roll ? was : next));
    };
    window.addEventListener("deviceorientation", on);
    return () => window.removeEventListener("deviceorientation", on);
    // Listening doesn't wait for the answer: once allowed, the readings just start coming
  }, [test.tilt]);
  const ask = can && silent && !tilt && !asked && !test.tilt
    ? () => {
      setAsked(true);
      // The same tap allows motion too (the shake check); both asked inside the tap, as iOS needs
      void (DeviceOrientationEvent as unknown as Asking).requestPermission!().then((r) => r === "denied" && setDenied(true), () => undefined);
      if (typeof DeviceMotionEvent !== "undefined") void (DeviceMotionEvent as unknown as Asking).requestPermission?.().catch(() => undefined);
    }
    : undefined;
  return { tilt: test.tilt ?? tilt, ask, denied: denied && !tilt && !test.tilt };
}

/**
 * A blind round (?camblind=N): asks for motion in the tap that opens the camera, before the camera's own request, so
 * an iPhone's log gets the tilt and turning from the first photo with no level shown. iOS asks only from a tap, so
 * this runs at once, never after an await; neither answer is waited for, and a no just leaves the log without them.
 */
export function askMotionForBlind(blind: boolean | undefined) {
  if (!blind) return;
  for (const E of [globalThis.DeviceMotionEvent, globalThis.DeviceOrientationEvent] as unknown as (Asking | undefined)[]) {
    try {
      void E?.requestPermission?.().catch(() => undefined);
    } catch {
      // not from a tap, or not asked here: carry on without it
    }
  }
}
