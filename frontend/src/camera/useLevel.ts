import { useEffect, useState } from "react";
import type { CamTest } from "./camtest";
import { downOf, smooth, tiltFrom, type Down, type Tilt } from "./level";

type Asking = { requestPermission?: () => Promise<"granted" | "denied"> };

/** Refused once: the browser won't ask again on this page, so neither do we. */
let refused = false;

/** The screen's turn; older iPhones have only window.orientation (-90 there is 270 here). */
const screenTurn = (): number => screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0;

/**
 * The phone's tilt, live. It listens at once: most browsers just send it (Android, Chrome on a computer). Only if
 * nothing comes within a second and the browser can ask (an iPhone, after a tap) is `ask` set. A computer with no
 * sensor gives no tilt, so no level is shown. A test's fixed tilt (camtest) wins.
 */
export function useLevel(test: CamTest): { tilt?: Tilt; ask?: () => void } {
  const [tilt, setTilt] = useState<Tilt | undefined>(test.tilt);
  // Only a phone or tablet is worth asking: a computer's browser may be able to ask but has nothing to tell
  const can = typeof DeviceOrientationEvent !== "undefined" && typeof (DeviceOrientationEvent as unknown as Asking).requestPermission === "function"
    && !!globalThis.matchMedia?.("(pointer: coarse)").matches;
  const [silent, setSilent] = useState(false);
  const [asked, setAsked] = useState(refused);
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (test.tilt || tilt || !can || asked) return;
    const t = setTimeout(() => setSilent(true), 1000);
    return () => clearTimeout(t);
  }, [test.tilt, tilt, can, asked]);
  useEffect(() => {
    if (test.tilt || typeof window === "undefined") return;
    // Smoothed only while readings come quickly (a phone sends dozens a second): after a pause the new reading is
    // taken as it is, never left part-way
    let last = 0;
    let down: Down | undefined;
    const on = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      const now = performance.now();
      down = smooth(now - last < 200 ? down : undefined, downOf(e.beta, e.gamma));
      last = now;
      const next = tiltFrom(down, screenTurn());
      // The screen draws again only when the reading moved (a still phone sends the same numbers)
      setTilt((was) => (was && was.pitch === next.pitch && was.roll === next.roll ? was : next));
    };
    window.addEventListener("deviceorientation", on);
    return () => window.removeEventListener("deviceorientation", on);
    // It listens before the answer too, and again once allowed, for a browser that only then lets a listener in
  }, [test.tilt, allowed]);
  const ask = can && silent && !tilt && !asked && !test.tilt
    ? () => {
        setAsked(true);
        // Straight from the tap, or an iPhone won't ask
        void (DeviceOrientationEvent as unknown as Asking).requestPermission!()
          .then((answer) => { if (answer === "granted") setAllowed(true); else refused = true; })
          .catch(() => undefined);
      }
    : undefined;
  return { tilt: test.tilt ?? tilt, ask };
}
