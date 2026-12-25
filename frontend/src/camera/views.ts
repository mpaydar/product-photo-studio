import { useEffect, useState } from "react";
import type { Angle } from "../items/shots";
import type { View } from "./level";

/**
 * The angle a guided shot asks for: straight down for the top, 45° for everything together. None for a close-up, or
 * for a lit screen: it leans as its owner left it, and the camera should face it, whatever angle that is.
 */
export function viewOf(angle?: Angle): View | undefined {
  if (!angle || angle === "closeup" || angle === "screen") return undefined;
  if (angle === "top") return "top";
  if (angle === "together") return "three-quarter";
  return "front";
}

/** The camera works in the page: the browser has one, and the page is secure (https or this computer). */
export const canUseCamera = (): boolean => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && (globalThis.isSecureContext ?? false);

/** Whether this device has a camera at all: a computer often doesn't, and then there's no Take photos there. */
export function useHasCamera(): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!canUseCamera() || !navigator.mediaDevices.enumerateDevices) return;
    let gone = false;
    const look = () => void navigator.mediaDevices.enumerateDevices().then((d) => { if (!gone) setHas(d.some((x) => x.kind === "videoinput")); }).catch(() => undefined);
    look();
    navigator.mediaDevices.addEventListener?.("devicechange", look);
    return () => { gone = true; navigator.mediaDevices.removeEventListener?.("devicechange", look); };
  }, []);
  return has;
}
