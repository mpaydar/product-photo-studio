/**
 * What this camera really lets the page control, read from the browser and never assumed (camera pro controls,
 * step 1). The Image Capture spec's controls (focus, exposure, white balance, zoom, torch, points of interest) come
 * through track.getCapabilities() and getSettings() where the browser has them: Chrome on Android, mostly; iPhone
 * Safari gives few or none. What's missing here is done on the photo instead (the still's own adjustments).
 *
 * A control counts only if the browser knows the constraint (getSupportedConstraints) AND this camera reports it
 * (getCapabilities); `confirm` then checks after applyConstraints that the setting really took (getSettings).
 */

/** A numeric control's range, as the camera reports it. */
export interface Range {
  min: number;
  max: number;
  step: number;
}

/** The Image Capture spec's modes for focus, exposure and white balance. */
export type Mode = "none" | "manual" | "single-shot" | "continuous";

/** The raw capabilities, as a browser may give them: everything optional, anything may be malformed. */
export interface RawCapabilities {
  focusMode?: unknown;
  exposureMode?: unknown;
  whiteBalanceMode?: unknown;
  focusDistance?: unknown;
  exposureCompensation?: unknown;
  exposureTime?: unknown;
  iso?: unknown;
  colorTemperature?: unknown;
  brightness?: unknown;
  contrast?: unknown;
  saturation?: unknown;
  sharpness?: unknown;
  zoom?: unknown;
  torch?: unknown;
  facingMode?: unknown;
  width?: unknown;
  height?: unknown;
}

/** The photo side (ImageCapture.getPhotoCapabilities), where there is one. */
export interface RawPhotoCapabilities {
  imageWidth?: unknown;
  imageHeight?: unknown;
  fillLightMode?: unknown;
}

export interface CameraControls {
  /** Tap a point to focus there (pointsOfInterest with a single-shot or continuous focus). */
  focus: { modes: Mode[]; tap: boolean; lock: boolean; distance?: Range };
  /** Tap a point to expose for it; lock; the compensation slider (in EV). */
  exposure: { modes: Mode[]; tap: boolean; lock: boolean; compensation?: Range; time?: Range; iso?: Range };
  /** White balance: auto or locked, and presets by colour temperature (kelvin). */
  whiteBalance: { modes: Mode[]; lock: boolean; temperature?: Range };
  /** Image tuning in the camera itself; where missing, the still's own adjustment does it. */
  contrast?: Range;
  brightness?: Range;
  saturation?: Range;
  sharpness?: Range;
  /** Optical or digital zoom: 2x for close-ups when max reaches 2. */
  zoom?: Range;
  torch: boolean;
  pointsOfInterest: boolean;
  /** Full-size stills through ImageCapture.takePhoto, bigger than the preview where the camera allows. */
  still: { takePhoto: boolean; width?: Range; height?: Range; flash: boolean };
  /** Whether any of it is live in the camera; false: everything is done on the photo (an iPhone, likely). */
  any: boolean;
}

const MODES: readonly Mode[] = ["none", "manual", "single-shot", "continuous"];

/** A range only if it's a real one: finite numbers, min below max, a positive step (a missing step: 1/100 of it). */
export function rangeOf(x: unknown): Range | undefined {
  if (!x || typeof x !== "object") return undefined;
  const { min, max, step } = x as { min?: unknown; max?: unknown; step?: unknown };
  if (typeof min !== "number" || typeof max !== "number" || !Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return undefined;
  const s = typeof step === "number" && Number.isFinite(step) && step > 0 ? step : (max - min) / 100;
  return { min, max, step: s };
}

export function modesOf(x: unknown): Mode[] {
  return Array.isArray(x) ? MODES.filter((m) => x.includes(m)) : [];
}

/** The constraint names the browser knows; none when it can't say. */
export type Supported = Partial<Record<keyof RawCapabilities | "pointsOfInterest", boolean>>;

/**
 * The controls this camera gives the page. `supported` is navigator.mediaDevices.getSupportedConstraints(), `caps`
 * track.getCapabilities(), `photo` ImageCapture's getPhotoCapabilities() when there is one.
 */
export function controlsOf(supported: Supported, caps: RawCapabilities, photo?: RawPhotoCapabilities, takePhoto = false): CameraControls {
  const known = (k: keyof Supported) => supported[k] === true;
  const range = (k: keyof RawCapabilities) => (known(k) ? rangeOf(caps[k]) : undefined);
  const modes = (k: "focusMode" | "exposureMode" | "whiteBalanceMode") => (known(k) ? modesOf(caps[k]) : []);
  const focusModes = modes("focusMode"), exposureModes = modes("exposureMode"), wbModes = modes("whiteBalanceMode");
  const poi = known("pointsOfInterest");
  // A tap needs somewhere to point and a mode that acts on it
  const acts = (m: Mode[]) => m.includes("single-shot") || m.includes("continuous");
  // A lock: hold what it found (manual), with a way back (continuous)
  const locks = (m: Mode[]) => m.includes("manual") && m.includes("continuous");
  const torch = known("torch") && (caps.torch === true || (Array.isArray(caps.torch) && caps.torch.includes(true)));
  const fill = Array.isArray(photo?.fillLightMode) ? (photo.fillLightMode as unknown[]) : [];
  const out: CameraControls = {
    focus: { modes: focusModes, tap: poi && acts(focusModes), lock: locks(focusModes), distance: range("focusDistance") },
    exposure: { modes: exposureModes, tap: poi && acts(exposureModes), lock: locks(exposureModes), compensation: range("exposureCompensation"), time: range("exposureTime"), iso: range("iso") },
    whiteBalance: { modes: wbModes, lock: locks(wbModes), temperature: range("colorTemperature") },
    contrast: range("contrast"),
    brightness: range("brightness"),
    saturation: range("saturation"),
    sharpness: range("sharpness"),
    zoom: range("zoom"),
    torch,
    pointsOfInterest: poi,
    still: { takePhoto, width: rangeOf(photo?.imageWidth), height: rangeOf(photo?.imageHeight), flash: fill.includes("flash") },
    any: false,
  };
  out.any = out.focus.tap || out.focus.lock || out.exposure.tap || out.exposure.lock || !!out.exposure.compensation
    || out.whiteBalance.lock || !!out.whiteBalance.temperature || !!out.contrast || !!out.zoom || out.torch;
  return out;
}

/** The nearest value the camera takes: within its range, on its step. */
export function snap(value: number, r: Range): number {
  const v = Math.min(r.max, Math.max(r.min, value));
  const n = Math.round((v - r.min) / r.step);
  return Math.min(r.max, Number((r.min + n * r.step).toFixed(6)));
}

/** Whether a setting the camera now reports is what was asked (a step's slack, or the same mode). */
export function took(asked: unknown, now: unknown, r?: Range): boolean {
  if (typeof asked === "number" && typeof now === "number") return Math.abs(asked - now) <= (r ? r.step / 2 + 1e-9 : 1e-9);
  return asked === now;
}

/** The track as this module needs it: the Image Capture spec's parts are optional, and lib.dom lacks most of them. */
export interface ControlTrack {
  getCapabilities?: () => RawCapabilities;
  getSettings: () => Record<string, unknown>;
  applyConstraints: (c: { advanced: Record<string, unknown>[] }) => Promise<void>;
}

/**
 * Sets one control and reads it back: true only when the camera reports the value asked. Never throws; a camera
 * that says yes and does nothing shows as false, so its control can be hidden or done on the photo instead.
 */
export async function confirm(track: ControlTrack, name: string, value: unknown, r?: Range): Promise<boolean> {
  try {
    const v = typeof value === "number" && r ? snap(value, r) : value;
    await track.applyConstraints({ advanced: [{ [name]: v }] });
    return took(v, track.getSettings()[name], r);
  } catch {
    return false;
  }
}

/** The controls for a live track; all off when the browser gives nothing (never throws). */
export async function readControls(track: ControlTrack, supported: Supported | undefined = globalThis.navigator?.mediaDevices?.getSupportedConstraints?.() as Supported | undefined): Promise<CameraControls> {
  let caps: RawCapabilities = {};
  try {
    caps = track.getCapabilities?.() ?? {};
  } catch {
    caps = {};
  }
  let photo: RawPhotoCapabilities | undefined;
  let takePhoto = false;
  const IC = (globalThis as { ImageCapture?: new (t: unknown) => { getPhotoCapabilities?: () => Promise<RawPhotoCapabilities>; takePhoto?: unknown } }).ImageCapture;
  if (IC) {
    try {
      const ic = new IC(track);
      takePhoto = typeof ic.takePhoto === "function";
      photo = await ic.getPhotoCapabilities?.();
    } catch {
      photo = undefined;
    }
  }
  return controlsOf(supported ?? {}, caps, photo, takePhoto);
}

/** A camera as enumerateDevices gives it, with its facing where the browser says (InputDeviceInfo.getCapabilities). */
export interface Lens {
  deviceId: string;
  label: string;
  facing?: string;
  /** Only from the phone's own camera (native/definitions.ts NativeLens); a browser doesn't say. */
  kind?: string;
  /** Against the main lens: 0.5, 1, 3… */
  zoom?: number;
  minFocusM?: number;
}

/**
 * The main back lens: the one most phones take their best close shots with. Labels are all a page has: iPhone
 * Safari says "Back Camera", "Back Ultra Wide Camera", "Back Telephoto Camera", "Back Dual Wide Camera"…; Android
 * Chrome "camera2 0, facing back", with the main lens usually the lowest number. Undefined when nothing says back
 * (then facingMode environment stays the choice).
 */
export function mainBack(lenses: readonly Lens[]): Lens | undefined {
  const back = lenses.filter((l) => l.facing === "environment" || /\bback\b|rear|environment/i.test(l.label));
  if (back.length === 0) return undefined;
  const odd = /ultra|tele|depth|infrared|\bir\b|macro|wide angle|dual|triple/i;
  const plain = back.filter((l) => !odd.test(l.label));
  const pool = plain.length ? plain : back;
  const num = (l: Lens) => {
    const m = /camera2?\s*(\d+)/i.exec(l.label);
    return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
  };
  return [...pool].sort((a, b) => num(a) - num(b))[0];
}

/** For a tester's check on a real phone (?camcaps=1): the map as short lines, with nothing about the person. */
export function describeControls(c: CameraControls): string[] {
  const r = (x?: Range) => (x ? `${x.min}…${x.max} step ${x.step}` : "no");
  return [
    `focus: ${c.focus.modes.join("/") || "no"}; tap ${c.focus.tap ? "yes" : "no"}; lock ${c.focus.lock ? "yes" : "no"}; distance ${r(c.focus.distance)}`,
    `exposure: ${c.exposure.modes.join("/") || "no"}; tap ${c.exposure.tap ? "yes" : "no"}; lock ${c.exposure.lock ? "yes" : "no"}; EV ${r(c.exposure.compensation)}`,
    `white balance: ${c.whiteBalance.modes.join("/") || "no"}; kelvin ${r(c.whiteBalance.temperature)}`,
    `contrast ${r(c.contrast)}; zoom ${r(c.zoom)}; torch ${c.torch ? "yes" : "no"}`,
    `still: takePhoto ${c.still.takePhoto ? "yes" : "no"}; ${c.still.width ? `up to ${c.still.width.max}×${c.still.height?.max ?? "?"}` : "preview size"}; flash ${c.still.flash ? "yes" : "no"}`,
    c.any ? "camera controls: some live" : "camera controls: none live (done on the photo)",
  ];
}
