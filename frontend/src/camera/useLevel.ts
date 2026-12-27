import { useEffect, useState } from "react";
import { inApp } from "../lib/inApp";
import type { CamTest } from "./camtest";
import { downOf, screenAngle, tiltFrom, toward, type Down, type Tilt } from "./level";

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
    // Each frame goes on toward the newest reading until it's there, so it never stops part-way when readings stop
    let shown: Down | undefined;
    let newest: Down | undefined;
    let frame = 0;
    let last = 0;
    const step = (now: number) => {
      frame = 0;
      if (!newest) return;
      shown = shown ? toward(shown, newest, Math.max(0, now - last)) : newest;
      last = now;
      const next = tiltFrom(shown, screenAngle());
      // The screen draws again only when the reading moved (a still phone sends the same numbers)
      setTilt((was) => (was && was.pitch === next.pitch && was.roll === next.roll ? was : next));
      if (shown !== newest) frame = requestAnimationFrame(step);
    };
    const on = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      newest = downOf(e.beta, e.gamma);
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    window.addEventListener("deviceorientation", on);
    return () => {
      window.removeEventListener("deviceorientation", on);
      cancelAnimationFrame(frame);
    };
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
 * Asks for motion in the tap that opens the camera, before the camera's own request: in the iPhone app, so the level is
 * there without a button (the app allows its own page motion, so no question shows), and for a blind round (?camblind=N),
 * so its log gets the tilt and turning from the first photo with no level shown. iOS gives it only to a tap, so this runs
 * at once, never after an await; neither answer is waited for. Without one there's no level, and the button is offered.
 */
export function askMotion(blind: boolean | undefined) {
  if (!blind && !inApp()) return;
  for (const E of [globalThis.DeviceMotionEvent, globalThis.DeviceOrientationEvent] as unknown as (Asking | undefined)[]) {
    try {
      void E?.requestPermission?.().catch(() => undefined);
    } catch {
      // not from a tap, or not asked here: carry on without it
    }
  }
}
