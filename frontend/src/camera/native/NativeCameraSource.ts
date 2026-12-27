import type { Box } from "../box";
import { controlsOf, mainBack, type CameraControls, type Lens } from "../capabilities";
import type { Frame } from "../checks";
import type { Point } from "../controls";
import { CameraError, type CameraErrorCode, type CameraSource, type Captured, type LockKind, type SourceEvent } from "../source";
import type { NativeCapabilities, PreviewRect, StudioCameraPlugin } from "./definitions";

/**
 * The iPhone's own camera through the studio-camera plugin: the preview is drawn by iOS behind the see-through web
 * view (`behind`), in the box the screen gives with place(); everything else is the same contract as the web's.
 * Written to the contract in definitions.ts.
 */
export class NativeCameraSource implements CameraSource {
  readonly kind = "native" as const;
  readonly behind = true;
  private readonly plugin: StudioCameraPlugin;
  private running = false;
  private gen = 0;
  /** The newest start: an older one that answers late must not stop it. */
  private newest = 0;
  private dims?: { width: number; height: number };
  private lens = "";
  private rect: PreviewRect = { x: 0, y: 0, width: 0, height: 0 };
  private known?: CameraControls;
  private ev?: number;
  private readonly listeners = new Map<SourceEvent, Set<() => void>>();
  private readonly removers: (() => Promise<void>)[] = [];
  private readonly scratch = typeof document !== "undefined" ? document.createElement("canvas") : undefined;

  constructor(plugin: StudioCameraPlugin) {
    this.plugin = plugin;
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

  /** The picture box on the screen, where iOS draws the preview under the page. */
  place(rect: PreviewRect) {
    this.rect = rect;
    if (this.running) void this.plugin.setPreviewRect(rect).catch(() => undefined);
  }

  async start(opts: { lensId?: string } = {}) {
    this.stop();
    const gen = (this.newest = ++this.gen);
    try {
      const r = await this.plugin.start({ lens: opts.lensId, rect: this.rect });
      if (gen !== this.gen) {
        if (this.newest === gen) void this.plugin.stop().catch(() => undefined);
        throw new CameraError("stopped");
      }
      this.running = true;
      this.dims = { width: r.width, height: r.height };
      this.lens = r.lens;
    } catch (e) {
      if (e instanceof CameraError) throw e;
      if (gen !== this.gen) throw new CameraError("stopped");
      throw new CameraError(codeOf(e, opts.lensId ? "lens" : "unavailable"));
    }
    const map = { ended: "ended", interrupted: "mute", resumed: "unmute", size: "size" } as const;
    for (const [from, to] of Object.entries(map) as [keyof typeof map, SourceEvent][]) {
      void this.plugin.addListener(from, (d) => {
        if (gen !== this.gen) return;
        if (d?.width && d.height) this.dims = { width: d.width, height: d.height };
        this.emit(to);
      }).then((h) => this.removers.push(h.remove), () => undefined);
    }
  }

  /** The native camera never waits for a tap to play. */
  async resume() {}

  stop() {
    this.gen++;
    this.removers.splice(0).forEach((remove) => void remove().catch(() => undefined));
    if (this.running) void this.plugin.stop().catch(() => undefined);
    this.running = false;
    this.known = undefined;
    this.ev = undefined;
  }

  alive() {
    return this.running;
  }

  async wake(): Promise<"ok" | "restart" | "play"> {
    return this.running ? "ok" : "restart";
  }

  size() {
    return this.running ? this.dims : undefined;
  }

  label() {
    return this.lens || "camera";
  }

  async capabilities() {
    if (this.known) return this.known;
    let n: NativeCapabilities | undefined;
    try {
      n = await this.plugin.capabilities();
    } catch {
      n = undefined;
    }
    const c = controlsOf(n?.supported ?? {}, n?.caps ?? {}, n?.photo, !!n);
    if (this.running) this.known = c;
    return c;
  }

  exposureBias() {
    return this.ev ?? 0;
  }

  private async call(f: () => Promise<unknown>): Promise<boolean> {
    if (!this.running) return false;
    try {
      await f();
      return true;
    } catch {
      return false;
    }
  }

  setFocusExposurePoint(p: Point) {
    return this.call(() => this.plugin.setFocusExposurePoint({ x: p.x, y: p.y }));
  }

  setLock(what: LockKind, on: boolean) {
    const p = this.plugin;
    const f = { focus: [p.lockFocus, p.unlockFocus], exposure: [p.lockExposure, p.unlockExposure], whiteBalance: [p.lockWhiteBalance, p.unlockWhiteBalance] }[what][on ? 0 : 1];
    return this.call(() => f.call(p));
  }

  async setExposureBias(ev: number) {
    const done = await this.call(() => this.plugin.setExposureBias({ ev }));
    if (done) this.ev = ev;
    return done;
  }

  setManualExposure(m: { iso: number; durationMs: number } | "auto") {
    return this.call(() => (m === "auto" ? this.plugin.setAutoExposure() : this.plugin.setManualExposure(m)));
  }

  setWhiteBalance(wb: { kelvin: number; tint?: number } | "auto") {
    return this.call(() => (wb === "auto" ? this.plugin.setAutoWhiteBalance() : this.plugin.setWhiteBalance(wb)));
  }

  setZoom(zoom: number) {
    return this.call(() => this.plugin.setZoom({ zoom }));
  }

  setTorch(on: boolean) {
    return this.call(() => this.plugin.setTorch({ on }));
  }

  async listLenses() {
    try {
      const r = await this.plugin.listLenses();
      const all: Lens[] = r.lenses.map((l) => ({ deviceId: l.id, label: l.label, facing: "environment", kind: l.kind, zoom: l.zoom, minFocusM: l.minFocusM }));
      const main = all.find((l) => l.deviceId === r.main) ?? mainBack(all);
      return { all, main, current: r.current, zoom: r.zoom, nativeZooms: r.nativeZooms };
    } catch {
      return { all: [] };
    }
  }

  async selectLens(id: string) {
    if (!this.running) return false;
    try {
      const r = await this.plugin.selectLens({ id });
      this.dims = { width: r.width, height: r.height };
      this.lens = id;
      this.known = undefined;
      this.emit("size");
      return true;
    } catch {
      return false;
    }
  }

  async distance(box?: Box) {
    if (!this.running) return undefined;
    return this.plugin.distance({ box }).catch(() => undefined);
  }

  async measureDistance(on: boolean) {
    if (!this.running) return false;
    try {
      const r = await this.plugin.measureDistance({ on });
      this.dims = { width: r.width, height: r.height };
      this.emit("size");
      return true;
    } catch {
      return false;
    }
  }

  async previewFrame(maxSide: number): Promise<Frame | undefined> {
    if (!this.running || !this.scratch) return undefined;
    try {
      const r = await this.plugin.previewFrame({ maxSide });
      const bytes = Uint8Array.from(atob(r.jpeg), (ch) => ch.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      this.scratch.width = bitmap.width;
      this.scratch.height = bitmap.height;
      const ctx = this.scratch.getContext("2d", { willReadFrequently: true });
      if (!ctx) return undefined;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return ctx.getImageData(0, 0, this.scratch.width, this.scratch.height);
    } catch {
      return undefined;
    }
  }

  async capture(opts: { maxDimensions?: { width: number; height: number }; box?: Box } = {}): Promise<Captured | undefined> {
    if (!this.running) return undefined;
    try {
      const r = await this.plugin.capture({ maxDimensions: opts.maxDimensions, quality: 0.92, box: opts.box });
      let blob: Blob, map: Blob | undefined;
      try {
        const file = await fetch(r.webPath);
        if (!file.ok) return undefined;
        blob = await file.blob();
        if (r.depth) map = await fetch(r.depth.webPath).then((d) => (d.ok ? d.blob() : undefined)).catch(() => undefined);
      } finally {
        void this.plugin.releasePhoto({ webPath: r.webPath }).catch(() => undefined);
      }
      return {
        blob, width: r.width, height: r.height, exif: r.exif, depth: map && r.depth && { map, info: r.depth.info },
        meta: { source: "native", lens: r.lens, zoom: r.zoom, exposureBias: r.exposureBias, iso: r.iso, exposureTime: r.durationMs, whiteBalance: r.kelvin ? `${r.kelvin}K` : undefined, kelvin: r.kelvin, lensKind: r.lensKind, focusPosition: r.focusPosition, minFocusM: r.minFocusM, zoomNative: r.zoomNative, focusing: r.focusing, lidar: r.lidar, distanceM: r.distanceM,
          depth: map && r.depth && { from: r.depth.info.from, width: r.depth.info.width, height: r.depth.info.height, ageMs: r.depth.info.dt_ms, measured: r.depth.measured },
          noDepth: r.depth && !map ? "none" : r.noDepth, tookMs: r.tookMs, turned: r.turned, torch: r.torch, whiteGains: r.whiteGains, exposureOffset: r.exposureOffset, meterPoint: r.meterPoint },
      };
    } catch {
      return undefined;
    }
  }
}

function codeOf(e: unknown, fallback: CameraErrorCode): CameraErrorCode {
  const code = (e as { code?: string })?.code;
  return code === "denied" ? "denied" : code === "stopped" ? "stopped" : fallback;
}
