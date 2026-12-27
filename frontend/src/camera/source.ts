import type { Box } from "./box";
import { confirm, mainBack, readControls, type CameraControls, type ControlTrack, type Lens } from "./capabilities";
import type { Frame } from "./checks";
import type { Depth } from "./depth";
import { lockConstraints, tapConstraints, unlockConstraints, type Point } from "./controls";

/**
 * Where the camera's picture and controls come from, so the camera screen, its guides, checks and tips don't care:
 * - WebCameraSource: the browser's camera (getUserMedia), today's camera on every phone and computer;
 * - NativeCameraSource (to come): the iPhone's own camera through a Capacitor plugin (Swift, AVFoundation), its
 *   preview under a see-through web view, with every control the phone has.
 * Every call is error-tolerant: a control the camera refuses leaves it as it was, and says so by its result.
 */
export interface CameraSource {
  readonly kind: "web" | "native";
  /**
   * The preview is drawn by the phone under the page (native), not in the page's <video>: the camera screen goes
   * see-through over the picture and tells the source where the picture box is (place).
   */
  readonly behind?: boolean;
  place?(rect: { x: number; y: number; width: number; height: number }): void;
  /**
   * Starts the camera (on `lensId` when given). Rejects with a CameraError: "denied" or "unavailable" (no way in),
   * "play" (the browser wants a tap: call resume() from one), "lens" (that lens wouldn't open), "stopped".
   */
  start(opts?: { lensId?: string }): Promise<void>;
  /** After a "play" refusal: from the seller's tap. */
  resume(): Promise<void>;
  /** Stops the camera and lets it go; safe to call at any time, more than once. */
  stop(): void;
  /** Whether the camera is still running (false once the phone ended it). */
  alive(): boolean;
  /**
   * How far the picture has played, to tell a frozen one (a track stopped without an "ended" event, as the spec has
   * it for stop()): it moves while the picture does. Undefined when not playing, or when the source can't tell.
   */
  progress?(): number | undefined;
  /** Shown again after the page was hidden: "ok" (it plays on), "restart" (it ended: start afresh), "play" (wants a tap). */
  wake(): Promise<"ok" | "restart" | "play">;
  /** The picture's size, as the camera gives it; undefined before it starts. */
  size(): { width: number; height: number } | undefined;
  /** "ended": the phone took the camera away; "mute"/"unmute": for a while (a call); "size": the picture turned. */
  on(event: SourceEvent, f: () => void): () => void;
  /** A short name for the camera in use ("Back Camera"), for the camcaps readout. */
  label(): string;

  /** What this camera really lets us control (capabilities.ts); all off until it's live. The native plugin mirrors it. */
  capabilities(): Promise<CameraControls>;
  /** Focus and expose at a point on the picture (0..1 from the top left). False when the camera can't be pointed. */
  setFocusExposurePoint(p: Point): Promise<boolean>;
  /** Hold focus, exposure or white balance where they are now (AE/AF lock is focus and exposure); false: hand it back. */
  setLock(what: LockKind, on: boolean): Promise<boolean>;
  /** Exposure compensation, in EV. */
  setExposureBias(ev: number): Promise<boolean>;
  /** A fixed ISO and shutter time, or back to the camera's own. */
  setManualExposure(m: { iso: number; durationMs: number } | "auto"): Promise<boolean>;
  /** A colour temperature (kelvin, with an optional green/magenta tint), or back to the camera's own. */
  setWhiteBalance(wb: { kelvin: number; tint?: number } | "auto"): Promise<boolean>;
  setZoom(zoom: number): Promise<boolean>;
  setTorch(on: boolean): Promise<boolean>;
  /** The back lenses, the main one (for close-ups), the one in use and its zoom, and the zooms where it has real detail. */
  listLenses(): Promise<{ all: Lens[]; main?: Lens; current?: string; zoom?: number; nativeZooms?: number[] }>;
  /** Moves to another lens; the web restarts the camera on it, the plugin switches live. */
  selectLens(id: string): Promise<boolean>;
  /** The phone's own camera only, undefined while none runs. To what's in the box, only when that's sure; without one, to the middle of the picture. */
  distance?(box?: Box): Promise<Distance | undefined>;
  measureDistance?(on: boolean): Promise<boolean>;

  /** A small copy of the picture for the live checks, `maxSide` on its long side; undefined when there's none yet. */
  previewFrame(maxSide: number): Promise<Frame | undefined>;
  /** The photo, as big as the camera can within `maxDimensions`, with what it was taken with; undefined when none. */
  capture(opts?: { maxDimensions?: { width: number; height: number }; box?: Box }): Promise<Captured | undefined>;
}

export type LockKind = "focus" | "exposure" | "whiteBalance";

export type SourceEvent = "ended" | "mute" | "unmute" | "size";

/** How far the middle of the picture is, where the phone can measure it (native/definitions.ts distance). */
export interface Distance {
  available: boolean;
  on: boolean;
  failed: boolean;
  metres?: number;
  zoom?: number;
  /** The closest the running camera focuses, in metres; absent when the phone doesn't say. */
  minFocusM?: number;
}

export interface Captured {
  blob: Blob;
  width: number;
  height: number;
  meta: CaptureMeta;
  /** The camera's EXIF, where the plugin gives it (the web's video frame has none). Never location: the plugin drops GPS. */
  exif?: Record<string, unknown>;
  depth?: Depth;
}

/** What the photo was taken with, as far as the camera says. Nothing about the person or place. */
export interface CaptureMeta {
  source: "web" | "native";
  lens?: string;
  zoom?: number;
  /** From the phone's own camera only (native/definitions.ts NativeCaptureResult). */
  lensKind?: string;
  focusPosition?: number;
  minFocusM?: number;
  zoomNative?: boolean;
  focusing?: boolean;
  lidar?: boolean;
  distanceM?: number;
  /** The photo's depth map: where it's from, its size and age, how much of it was measured (0 to 1); or why there's none. */
  depth?: { from: "photo" | "stream"; width: number; height: number; ageMs: number; measured: number };
  noDepth?: string;
  /** From asking for the photo to having it. */
  tookMs?: number;
  /** How the photo was turned from the sensor's picture: 90 upright, 0 and 180 sideways. */
  turned?: number;
  torch?: boolean;
  whiteGains?: number[];
  exposureOffset?: number;
  meterPoint?: { x: number; y: number };
  exposureBias?: number;
  iso?: number;
  exposureTime?: number;
  whiteBalance?: string;
  /** The white balance's colour temperature, where the camera says. */
  kelvin?: number;
  locked?: boolean;
  /** A smaller photo than the camera's full size (a phone short of memory). */
  reduced?: boolean;
}

export type CameraErrorCode = "denied" | "unavailable" | "play" | "lens" | "stopped";

export class CameraError extends Error {
  readonly code: CameraErrorCode;
  constructor(code: CameraErrorCode) {
    super(code);
    this.code = code;
  }
}

/** The browser's camera: getUserMedia into the page's <video>, controls through the Image Capture constraints. */
export class WebCameraSource implements CameraSource {
  readonly kind = "web" as const;
  private stream?: MediaStream;
  private gen = 0;
  private readonly locks = new Set<LockKind>();
  private ev?: number;
  private known?: CameraControls;
  private readonly listeners = new Map<SourceEvent, Set<() => void>>();
  private readonly scratch = typeof document !== "undefined" ? document.createElement("canvas") : undefined;
  private scratchCtx?: CanvasRenderingContext2D | null;

  private readonly video: () => HTMLVideoElement | null;
  private lensId?: string;

  constructor(video: () => HTMLVideoElement | null) {
    this.video = video;
  }

  private track(): MediaStreamTrack | undefined {
    return this.stream?.getVideoTracks()[0];
  }

  private emit(e: SourceEvent) {
    this.listeners.get(e)?.forEach((f) => f());
  }

  on(event: SourceEvent, f: () => void) {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(f);
    return () => { set.delete(f); };
  }

  async start(opts: { lensId?: string } = {}) {
    this.stop();
    const gen = ++this.gen;
    this.lensId = opts.lensId;
    const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!media?.getUserMedia) throw new CameraError("unavailable");
    const which = opts.lensId ? { deviceId: { exact: opts.lensId } } : { facingMode: { ideal: "environment" } };
    let s: MediaStream;
    try {
      s = await media.getUserMedia({ video: { ...which, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
    } catch (e) {
      if (gen !== this.gen) throw new CameraError("stopped");
      if (opts.lensId) throw new CameraError("lens");
      throw new CameraError((e as DOMException)?.name === "NotAllowedError" ? "denied" : "unavailable");
    }
    // Stopped (or started again) while the browser was asking: this camera isn't wanted any more
    if (gen !== this.gen) {
      s.getTracks().forEach((t) => t.stop());
      throw new CameraError("stopped");
    }
    this.stream = s;
    const v = this.video();
    if (!v) throw new CameraError("stopped");
    v.srcObject = s;
    const t = s.getVideoTracks()[0];
    t?.addEventListener("ended", () => { if (gen === this.gen) this.emit("ended"); });
    t?.addEventListener("mute", () => { if (gen === this.gen) this.emit("mute"); });
    t?.addEventListener("unmute", () => { if (gen === this.gen) this.emit("unmute"); });
    v.onresize = () => { if (gen === this.gen && v.videoWidth) this.emit("size"); };
    try {
      await v.play();
    } catch {
      if (gen !== this.gen) throw new CameraError("stopped");
      throw new CameraError("play");
    }
    if (gen !== this.gen) throw new CameraError("stopped");
  }

  async resume() {
    const v = this.video();
    if (!v) throw new CameraError("stopped");
    try {
      await v.play();
    } catch {
      throw new CameraError("unavailable");
    }
  }

  stop() {
    this.gen++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    this.known = undefined;
    this.locks.clear();
    this.ev = undefined;
  }

  alive() {
    const t = this.track();
    return !!t && t.readyState !== "ended";
  }

  progress() {
    const v = this.video();
    return v && this.stream && !v.paused ? v.currentTime : undefined;
  }

  async wake(): Promise<"ok" | "restart" | "play"> {
    if (!this.stream) return "ok";
    if (!this.alive()) return "restart";
    const v = this.video();
    if (!v?.paused) return "ok";
    try {
      await v.play();
      return "ok";
    } catch {
      return "play";
    }
  }

  size() {
    const v = this.video();
    return v?.videoWidth ? { width: v.videoWidth, height: v.videoHeight } : undefined;
  }

  label() {
    return this.track()?.label || "camera";
  }

  async capabilities() {
    const t = this.track();
    if (!t) return readControls({ getSettings: () => ({}), applyConstraints: async () => undefined }, {});
    if (this.known) return this.known;
    const ct = t as unknown as ControlTrack;
    const c = await readControls(ct);
    // A phone left on fixed focus blurs every close-up: keep it finding focus by itself
    if (c.focus.modes.includes("continuous") && ct.getSettings().focusMode !== "continuous") await confirm(ct, "focusMode", "continuous");
    const ev = ct.getSettings().exposureCompensation;
    if (typeof ev === "number") this.ev = ev;
    if (t === this.track()) this.known = c;
    return c;
  }

  /** The exposure compensation the camera has now, once capabilities() has read it. */
  exposureBias() {
    return this.ev ?? 0;
  }

  private async apply(advanced: Record<string, unknown> | undefined): Promise<boolean> {
    const t = this.track();
    if (!advanced || !t) return false;
    try {
      await t.applyConstraints({ advanced: [advanced] } as MediaTrackConstraints);
      return true;
    } catch {
      return false;
    }
  }

  async setFocusExposurePoint(p: Point) {
    const c = await this.capabilities();
    // A new point hands back focus and exposure, as a phone's own camera does
    for (const k of ["focus", "exposure"] as const) if (this.locks.has(k)) await this.setLock(k, false);
    return this.apply(tapConstraints(c, p));
  }

  async setLock(what: LockKind, on: boolean) {
    const c = await this.capabilities();
    const now = (this.track()?.getSettings() ?? {}) as unknown as Record<string, unknown>;
    let ask: Record<string, unknown> | undefined;
    if (what === "whiteBalance") ask = c.whiteBalance.lock ? { whiteBalanceMode: on ? "manual" : "continuous" } : undefined;
    else {
      const only = what === "focus" ? { ...c, exposure: { ...c.exposure, lock: false } } : { ...c, focus: { ...c.focus, lock: false } };
      ask = on ? lockConstraints(only, now) : unlockConstraints(only);
    }
    const done = await this.apply(ask);
    if (done && on) this.locks.add(what);
    if (!on) this.locks.delete(what);
    return done;
  }

  async setExposureBias(ev: number) {
    const c = await this.capabilities();
    if (!c.exposure.compensation) return false;
    if (this.ev === ev) return true;
    this.ev = ev;
    return this.apply({ exposureCompensation: ev });
  }

  async setManualExposure(m: { iso: number; durationMs: number } | "auto") {
    const c = await this.capabilities();
    if (m === "auto") return c.exposure.modes.includes("continuous") && this.apply({ exposureMode: "continuous" });
    // The spec's exposureTime is in 100 µs units
    if (!c.exposure.lock || !c.exposure.time || !c.exposure.iso) return false;
    return this.apply({ exposureMode: "manual", exposureTime: m.durationMs * 10, iso: m.iso });
  }

  async setWhiteBalance(wb: { kelvin: number; tint?: number } | "auto") {
    const c = await this.capabilities();
    if (wb === "auto") return c.whiteBalance.modes.includes("continuous") && this.apply({ whiteBalanceMode: "continuous" });
    // No tint on the web: kelvin only
    return !!c.whiteBalance.temperature && this.apply({ whiteBalanceMode: "manual", colorTemperature: wb.kelvin });
  }

  async setZoom(zoom: number) {
    const c = await this.capabilities();
    return !!c.zoom && this.apply({ zoom: Math.min(c.zoom.max, Math.max(c.zoom.min, zoom)) });
  }

  async setTorch(on: boolean) {
    const c = await this.capabilities();
    return c.torch && this.apply({ torch: on });
  }

  async selectLens(id: string) {
    try {
      await this.start({ lensId: id });
      this.emit("size");
      return true;
    } catch {
      return false;
    }
  }

  async listLenses() {
    const current = this.track()?.getSettings().deviceId ?? this.lensId;
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      const all: Lens[] = devices.map((d) => {
        let facing: string | undefined;
        try {
          const f = (d as unknown as { getCapabilities?: () => { facingMode?: string[] } }).getCapabilities?.().facingMode;
          facing = Array.isArray(f) ? f[0] : undefined;
        } catch {
          facing = undefined;
        }
        return { deviceId: d.deviceId, label: d.label, facing };
      });
      const back = all.filter((l) => l.facing === "environment" || /\bback\b|rear|environment/i.test(l.label));
      return { all: back, main: back.length > 1 ? mainBack(all) : undefined, current };
    } catch {
      return { all: [], current };
    }
  }

  async previewFrame(maxSide: number): Promise<Frame | undefined> {
    const v = this.video();
    if (!v?.videoWidth || !this.scratch) return undefined;
    this.scratchCtx ??= this.scratch.getContext("2d", { willReadFrequently: true });
    const ctx = this.scratchCtx;
    if (!ctx) return undefined;
    const k = maxSide / Math.max(v.videoWidth, v.videoHeight);
    const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    const from = downTo(v, v.videoWidth, v.videoHeight, w, h, this.steps);
    this.scratch.width = w;
    this.scratch.height = h;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(from, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h);
  }

  /** The halving steps' canvases, kept between frames. */
  private readonly steps: HTMLCanvasElement[] = [];

  capture(opts: { maxDimensions?: { width: number; height: number } } = {}): Promise<Captured | undefined> {
    const v = this.video();
    if (!v?.videoWidth) return Promise.resolve(undefined);
    // The video frame is as big as the web gets; maxDimensions only ever makes it smaller
    const cap = opts.maxDimensions;
    const k = cap ? Math.min(1, cap.width / v.videoWidth, cap.height / v.videoHeight) : 1;
    const w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    // What the camera says it's using now (exposureTime in 100 µs units), for keeping one item's look
    const set = (this.track()?.getSettings() ?? {}) as unknown as Record<string, unknown>;
    const num = (k: string) => (typeof set[k] === "number" ? (set[k] as number) : undefined);
    const time = num("exposureTime");
    const meta: CaptureMeta = {
      source: "web", lens: this.label(), exposureBias: this.ev, locked: this.locks.size > 0 || undefined,
      iso: num("iso"), exposureTime: time === undefined ? undefined : time / 10, kelvin: num("colorTemperature"),
    };
    // Short of memory, a phone may give no photo at full size: once more at half the size
    return new Promise((done) => {
      toJpeg(grab(v, w, h), (blob) => {
        if (blob) return done({ blob, width: w, height: h, meta });
        const hw = Math.round(w / 2), hh = Math.round(h / 2);
        toJpeg(grab(v, hw, hh), (b) => done(b ? { blob: b, width: hw, height: hh, meta: { ...meta, reduced: true } } : undefined));
      });
    });
  }
}

/**
 * The picture halved step by step until it's within twice the check frame's size (Habibi: one big drawImage step
 * samples only some pixels, so dim-light grain reads as detail and hides blur; halving averages them, as the
 * stills the limits were tuned on were). 4K to 320: four GPU draws, then the one readback as before.
 */
export function downTo(source: CanvasImageSource, sw: number, sh: number, w: number, h: number, keep: HTMLCanvasElement[]): CanvasImageSource {
  let from = source, fw = sw, fh = sh, i = 0;
  while (fw > w * 2 && fh > h * 2 && typeof document !== "undefined") {
    const c = (keep[i] ??= document.createElement("canvas"));
    const nw = Math.ceil(fw / 2), nh = Math.ceil(fh / 2);
    if (c.width !== nw || c.height !== nh) {
      c.width = nw;
      c.height = nh;
    }
    const ctx = c.getContext("2d");
    if (!ctx) break;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(from, 0, 0, nw, nh);
    from = c;
    fw = nw;
    fh = nh;
    i++;
  }
  return from;
}

/** A canvas of the picture as it is now, `width` by `height`; undefined when the phone can't make one that big. */
function grab(source: HTMLVideoElement, width: number, height: number): HTMLCanvasElement | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  try {
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(source, 0, 0, width, height);
    return canvas;
  } catch {
    free(canvas);
    return undefined;
  }
}

/** Hands a canvas's memory back now: iOS keeps it until the canvas is collected, and a full-size one is 30 MB or more. */
function free(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/** The canvas as a JPEG, then frees it; null when the browser couldn't make one. */
function toJpeg(canvas: HTMLCanvasElement | undefined, then: (blob: Blob | null) => void) {
  if (!canvas) return then(null);
  try {
    canvas.toBlob((blob) => { free(canvas); then(blob); }, "image/jpeg", 0.92);
  } catch {
    free(canvas);
    then(null);
  }
}
