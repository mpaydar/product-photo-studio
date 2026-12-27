/**
 * studio-camera: our own Capacitor plugin for the iPhone's camera, AVFoundation under a see-through web view
 * ("toBack"), so the React camera screen stays on top: its guides, checks and tips. The Swift side is in
 * native/studio-camera/ios (a draft until the Mac team builds it); this file is the contract both sides keep.
 *
 * Points are 0..1 of the preview as the seller sees it, from its top left (the plugin turns them into the
 * device's own coordinates). Every call rejects with { code } from StudioCameraErrorCode when it can't do it.
 * Nothing about the person or place leaves the plugin: capture takes it out of the photo's file and its EXIF.
 */

export type StudioCameraErrorCode = "denied" | "unavailable" | "lens" | "unsupported" | "busy" | "stopped";

/** Where the preview sits, in CSS pixels of the web view (the camera screen's picture box). */
export interface PreviewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeLens {
  id: string;
  /** As iOS names it: "Back Camera", "Back Ultra Wide Camera", "Back Telephoto Camera", "Back Triple Camera"… */
  label: string;
  /** "wide" (the main one), "ultraWide", "telephoto", or a virtual one that switches by itself ("dual", "triple"). */
  kind: "wide" | "ultraWide" | "telephoto" | "dual" | "dualWide" | "triple" | "other";
  /** The zoom factor it gives against the main lens (0.5, 1, 2, 3, 5…), for the lens chips. */
  zoom?: number;
  /** The closest it focuses, in metres (minimumFocusDistance), for close-ups. */
  minFocusM?: number;
}

/**
 * The capabilities, in the same shape the web reads them in (capabilities.ts controlsOf), so the screen shows the
 * same controls from either: `supported` as getSupportedConstraints, `caps` as track.getCapabilities.
 */
export interface NativeCapabilities {
  supported: Record<string, boolean>;
  caps: {
    focusMode?: string[];
    exposureMode?: string[];
    whiteBalanceMode?: string[];
    exposureCompensation?: { min: number; max: number; step: number };
    /** In 100 µs units, as the web spec has it. */
    exposureTime?: { min: number; max: number; step: number };
    iso?: { min: number; max: number; step: number };
    colorTemperature?: { min: number; max: number; step: number };
    zoom?: { min: number; max: number; step: number };
    torch?: boolean;
  };
  photo: { imageWidth?: { min: number; max: number; step: number }; imageHeight?: { min: number; max: number; step: number }; fillLightMode?: string[] };
  /** Native only: a green/magenta tint with the kelvin (−150…150), and full-size photos up to this. */
  tint?: { min: number; max: number; step: number };
  maxPhoto?: { width: number; height: number };
}

export interface NativeCaptureResult {
  /** A file the web view can read (Capacitor.convertFileSrc of the photo in the app's temporary folder). */
  webPath: string;
  width: number;
  height: number;
  mimeType: "image/jpeg" | "image/heic";
  /** The camera's EXIF, without GPS. */
  exif: Record<string, unknown>;
  lens: string;
  iso?: number;
  durationMs?: number;
  exposureBias?: number;
  kelvin?: number;
  zoom?: number;
  lensKind?: NativeLens["kind"];
  /** 0 (the lens's closest) to 1, at the shutter: not a distance, and not the same on another phone. */
  focusPosition?: number;
  minFocusM?: number;
  /** The sensor gives this zoom real detail; false is a digital crop. */
  zoomNative?: boolean;
  /** The focus was still on its way at the shutter. */
  focusing?: boolean;
  /** LiDAR was on, and what it measured at the shutter, to what's in the box: absent when it isn't sure. */
  lidar?: boolean;
  distanceM?: number;
  /** The depth map: a file like the photo's, deleted with it; `info` is the server's depth_info, `measured` the share that isn't a hole. */
  depth?: { webPath: string; info: Record<string, unknown> & { from: "photo" | "stream"; width: number; height: number; dt_ms: number }; measured: number };
  /** Why there is none: "skipped" (LiDAR's last start ended the app), "lens", "off", "none", "old" or "shape". */
  noDepth?: string;
  /** From asking iOS for the photo to having it. */
  tookMs?: number;
  /** How the photo was turned from the sensor's picture, in degrees: 90 upright, 0 and 180 sideways. */
  turned?: number;
  /** The phone's light was on at the shutter. */
  torch?: boolean;
  /** The white balance's gains at the shutter: red, green, blue. */
  whiteGains?: number[];
  /** How far the metered light was from the exposure aimed for, in EV, at the shutter. */
  exposureOffset?: number;
  /** Where exposure was metered, 0 to 1 of the sensor: sideways, whichever way the phone is held. */
  meterPoint?: { x: number; y: number };
}

export interface StudioCameraPlugin {
  /** Starts the back camera on `lens` (or the main one) behind the web view, in `rect`. The main one with LiDAR on, where there is one. */
  start(opts: { lens?: string; rect: PreviewRect }): Promise<{ width: number; height: number; lens: string }>;
  stop(): Promise<void>;
  /** The picture box moved (a turn, a sheet): the preview follows it. */
  setPreviewRect(rect: PreviewRect): Promise<void>;
  capabilities(): Promise<NativeCapabilities>;
  /** `zoom`: the running lens's now. `nativeZooms`: where its sensor gives real detail beyond 1 (2 on many main lenses). */
  listLenses(): Promise<{ lenses: NativeLens[]; current?: string; main?: string; zoom?: number; nativeZooms?: number[] }>;
  selectLens(opts: { id: string }): Promise<{ width: number; height: number }>;
  setFocusExposurePoint(opts: { x: number; y: number }): Promise<void>;
  lockFocus(): Promise<void>;
  unlockFocus(): Promise<void>;
  lockExposure(): Promise<void>;
  unlockExposure(): Promise<void>;
  lockWhiteBalance(): Promise<void>;
  unlockWhiteBalance(): Promise<void>;
  setExposureBias(opts: { ev: number }): Promise<void>;
  setManualExposure(opts: { iso: number; durationMs: number }): Promise<void>;
  setAutoExposure(): Promise<void>;
  setWhiteBalance(opts: { kelvin: number; tint?: number }): Promise<void>;
  setAutoWhiteBalance(): Promise<void>;
  setZoom(opts: { zoom: number }): Promise<void>;
  setTorch(opts: { on: boolean }): Promise<void>;
  /**
   * LiDAR's distance on or off, on the main lens only. It's a camera of its own in iOS: the picture blinks, focus and
   * exposure are free again, and photos may be smaller. A zoom that iOS doesn't allow with it switches it off;
   * one that it allows brings it back, unless it was switched off here.
   */
  measureDistance(opts: { on: boolean }): Promise<{ width: number; height: number }>;
  /**
   * `metres` only while LiDAR says so now: to what's in the box (as the server takes it) and only when sure, without a
   * box to the middle of the picture. `failed`: LiDAR is left out of this run, as the app ended when it was starting.
   * `minFocusM`: the closest the running camera focuses (with LiDAR on, the LiDAR camera's own); absent when iOS doesn't say.
   */
  distance(opts?: { box?: { x: number; y: number; w: number; h: number } }): Promise<{ available: boolean; on: boolean; failed: boolean; metres?: number; zoom?: number; minFocusM?: number }>;
  capture(opts: { maxDimensions?: { width: number; height: number }; quality?: number; box?: { x: number; y: number; w: number; h: number } }): Promise<NativeCaptureResult>;
  /** The page has read the photo: the plugin deletes its file. */
  releasePhoto(opts: { webPath: string }): Promise<void>;
  /** The newest preview frame, `maxSide` on its long side, as a small JPEG (base64), for the live checks. */
  previewFrame(opts: { maxSide: number }): Promise<{ width: number; height: number; jpeg: string }>;
  /** "ended": iOS took the camera (another app); "interrupted"/"resumed": for a while (a call); "size": it turned, with the new size. */
  addListener(event: "ended" | "interrupted" | "resumed" | "size", f: (data?: { width?: number; height?: number }) => void): Promise<{ remove: () => Promise<void> }>;
}

/** The plugin, when the app runs in the iPhone shell with it installed; undefined in a browser. */
export function studioCamera(): StudioCameraPlugin | undefined {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor;
  if (!cap?.isNativePlatform?.()) return undefined;
  return cap.Plugins?.StudioCamera as StudioCameraPlugin | undefined;
}

/**
 * The plugin's web side: in a browser there is no native camera (the web uses getUserMedia, WebCameraSource), so
 * every call says "unavailable". Registered as the plugin's web implementation once Capacitor is added.
 */
export const studioCameraWeb: StudioCameraPlugin = new Proxy({} as StudioCameraPlugin, {
  get: (_t, name) => (name === "then" ? undefined : () => Promise.reject(Object.assign(new Error("unavailable"), { code: "unavailable" }))),
});
