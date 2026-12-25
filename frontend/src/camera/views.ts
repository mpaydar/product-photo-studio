import { studioCamera } from "./native/definitions";
import "./native/register";
import { useEffect, useState } from "react";
import type { Angle } from "../items/shots";
import type { View } from "./level";

/**
 * The angle a guided shot asks for: straight down for the top and the underside, 45° for everything
 * together. None for a close-up, or for a lit screen: it leans as its owner left it, and the camera should face it.
 */
export function viewOf(angle?: Angle, shotId?: string): View | undefined {
  // A monitor's stand shows its shape and height adjustment: 45°, though its list says "under"
  if (shotId && Object.hasOwn(BY_SHOT, shotId)) return BY_SHOT[shotId];
  if (!angle || angle === "closeup" || angle === "screen") return undefined;
  // The underside and its label are shot from straight above, the item turned over
  if (angle === "top" || angle === "under") return "top";
  if (angle === "together") return "three-quarter";
  return "front";
}

/** Shots whose camera angle differs from their list's angle. */
const BY_SHOT: Record<string, View> = { "desktop_monitor.stand": "three-quarter" };

/** The camera works in the page: the iPhone app's own, or the browser has one and the page is secure (https or this computer). */
export const canUseCamera = (): boolean => !!studioCamera() || typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && (globalThis.isSecureContext ?? false);

/** Whether this device has a camera at all: a computer often doesn't, and then there's no Take photos there. */
export function useHasCamera(): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!canUseCamera() || !navigator.mediaDevices?.enumerateDevices) return;
    let gone = false;
    const look = () => void navigator.mediaDevices.enumerateDevices().then((d) => { if (!gone) setHas(d.some((x) => x.kind === "videoinput")); }).catch(() => undefined);
    look();
    navigator.mediaDevices.addEventListener?.("devicechange", look);
    return () => { gone = true; navigator.mediaDevices.removeEventListener?.("devicechange", look); };
  }, []);
  return has;
}
