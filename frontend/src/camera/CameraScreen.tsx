import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "../studio/ui";
import { forcedAnswers, readCamTest } from "./camtest";
import { MOTION_TIP, pickTip, SAVE_TIP, SHAKE_TIP, type CheckAnswer, type ShotCheck } from "./checks";
import { levelOf, PITCH, VIEW_NAME, type Level, type View } from "./level";
import { Overlay } from "./Overlay";
import { CHECK_MS, CHECK_PX, nextPace, shotChecks } from "./shotChecks";
import { useLevel } from "./useLevel";
import { describeControls, readControls, type ControlTrack } from "./capabilities";
import { shakeCounts, useShake } from "./shake";

// The checks' frame: CHECK_PX (320) on its long side, where the thresholds hold; the rate in nextPace
/** Ready only once everything has been right this long, so it doesn't blink. */
const READY_MS = 300;

/**
 * The camera, in the page: the rear camera with a thirds grid, a box the item should fill, a level and the angle
 * the shot asks for, and one tip at a time. Capture always works (warn, never block). Without a camera, or when
 * it isn't allowed, the seller picks a photo or uses the phone's own camera instead.
 */
/** How long a quiet hint stays up unchanged before it fades. */
const QUIET_MS = 3000;
/** How long the camera may take to start before the seller is offered another way (it still goes live if it comes). */
const START_MS = 8000;
/** A camera that keeps ending: at most this many restarts in RESTART_MS, then the seller gets the other ways in. */
const RESTARTS = 3;
const RESTART_MS = 10000;
/** How long "Couldn't save that photo" stays up. */
const NOTICE_MS = 4000;

/**
 * starting: asked for the camera. live: the picture is showing. paused: the phone took the camera away for a while
 * (a call, Siri). tap: the browser wouldn't play the picture until a tap. slow: no answer yet after START_MS.
 * none: no camera, or it wasn't allowed.
 */
type CamState = "starting" | "live" | "paused" | "tap" | "slow" | "none";

export function CameraScreen({ title, view, checks: given, multiple = false, onPhoto, onFallback, onPick, onClose }: {
  /** What the shot is, e.g. "Front". */
  title?: string;
  /** The angle the shot asks for; none for a close-up. */
  view?: View;
  /** The live shot checks (Habibi's piece mounts here); our first versions when none are given. */
  checks?: ShotCheck[];
  /** Stays open after a photo (the start screen); one photo, then closes (a guided shot). */
  multiple?: boolean;
  onPhoto: (file: File) => void;
  /** Opens the file picker or the phone's own camera; called from a tap, so the browser allows it. */
  onFallback: () => void;
  /** Opens the photo library (no camera): the camera's own Pick a photo. */
  onPick: () => void;
  onClose: () => void;
}) {
  const test = useMemo(() => readCamTest(), []);
  const checks = useMemo(() => given ?? shotChecks(), [given]);
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CamState>("starting");
  // Each new value starts the camera afresh (it ended, or the seller asked to try again)
  const [attempt, setAttempt] = useState(0);
  const restarts = useRef<number[]>([]);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [flash, setFlash] = useState(false);
  const [taken, setTaken] = useState(0);

  // The camera. A phone can end it under us: iOS stops it when the tab goes to the background, the screen locks or
  // another app takes the camera; then it starts again (at once if the page shows, else when it shows again), so the
  // seller never gets a frozen picture that still says Ready
  useEffect(() => {
    let stream: MediaStream | undefined;
    let over = false;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      setState("none");
      return;
    }
    setState("starting");
    const again = () => {
      if (over) return;
      over = true;
      const now = Date.now();
      restarts.current = restarts.current.filter((t) => now - t < RESTART_MS);
      if (restarts.current.length >= RESTARTS) {
        stream?.getTracks().forEach((t) => t.stop());
        return setState("none");
      }
      restarts.current.push(now);
      setAttempt((n) => n + 1);
    };
    // Some phones never answer while another app holds the camera: offer the other ways in, still listening
    const slow = setTimeout(() => !over && !stream && setState("slow"), START_MS);
    media.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false })
      .then(async (s) => {
        if (over) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        clearTimeout(slow);
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        const track = s.getVideoTracks()[0];
        track?.addEventListener("ended", () => { if (!document.hidden) again(); });
        track?.addEventListener("mute", () => { if (!over) setState((st) => (st === "live" ? "paused" : st)); });
        track?.addEventListener("unmute", () => { if (!over) setState((st) => (st === "paused" ? "live" : st)); });
        try {
          await v.play();
        } catch {
          if (!over) setState("tap");
          return;
        }
        if (over) return;
        setSize({ width: v.videoWidth, height: v.videoHeight });
        setState("live");
      })
      .catch(() => {
        if (over) return;
        clearTimeout(slow);
        setState("none");
      });
    // Shown again: a camera that ended while hidden starts afresh; one the browser paused plays on
    const shown = () => {
      if (document.hidden || over || !stream) return;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === "ended") return again();
      const v = video.current;
      if (v?.paused) v.play().catch(() => { if (!over) setState("tap"); });
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      over = true;
      clearTimeout(slow);
      document.removeEventListener("visibilitychange", shown);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [attempt]);
  const tryAgain = () => {
    restarts.current = [];
    setAttempt((n) => n + 1);
  };
  // ?camcaps=1: what this camera lets the page control, shown for a check on a real phone (and in the console)
  const [caps, setCaps] = useState<string[]>();
  useEffect(() => {
    if (!test.caps || state !== "live") return;
    const track = (video.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    if (!track) return;
    let over = false;
    void readControls(track as unknown as ControlTrack).then((c) => {
      if (over) return;
      const lines = [`${track.label || "camera"}`, ...describeControls(c)];
      console.info("[camera] controls:", c);
      setCaps(lines);
    });
    return () => { over = true; };
  }, [test.caps, state, attempt]);

  // The browser wanted a tap before it plays the picture
  const startTapped = () => {
    const v = video.current;
    v?.play().then(() => {
      setSize({ width: v.videoWidth, height: v.videoHeight });
      setState("live");
    }, () => setState("none"));
  };

  // The screen stays on while the camera is open (the seller is arranging the item; a locked screen ends the camera).
  // The browser lets go of it when the page hides, so it's asked for again when it shows; nothing where it isn't offered
  useEffect(() => {
    if (state !== "live") return;
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const hold = () => {
      if (document.hidden || !navigator.wakeLock) return;
      navigator.wakeLock.request("screen").then((l) => {
        if (over) return void l.release().catch(() => undefined);
        void lock?.release().catch(() => undefined);
        lock = l;
      }, () => undefined);
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release().catch(() => undefined);
    };
  }, [state]);

  // The phone turned: the picture's shape changed
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const on = () => v.videoWidth && setSize({ width: v.videoWidth, height: v.videoHeight });
    v.addEventListener("resize", on);
    return () => v.removeEventListener("resize", on);
  }, []);

  // The picture as it shows: the largest box of the picture's shape that fits the stage, so the guides sit on the
  // picture and never on the bars around it (object-fit: contain)
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number }>();
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setRoom({ width: e.contentRect.width, height: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const shown = fitBox(size, room);

  // The keyboard on a computer: Space or Enter takes the photo, Escape closes
  const keys = useRef({ take: () => {}, onClose });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); keys.current.onClose(); return; }
      const t = e.target as HTMLElement | null;
      if ((e.key === " " || e.key === "Enter") && !(t && t.closest("button,a,input,select,textarea"))) { e.preventDefault(); keys.current.take(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const { tilt, ask, denied } = useLevel(test);
  const { shaking, atShutter } = useShake(test);
  // A phone held upright: the quiet hint goes in a strip of its own under the top bar, never over the item
  // (as the desk: and land: variants in index.css; a media query can't say "not this and not that")
  const desk = useMatch("(min-width: 1024px) and (min-height: 500px)"), land = useMatch("(min-width: 640px) and (max-height: 499.98px)");
  const upright = !desk && !land;
  const lastLevel = useRef<Level>(undefined);
  const level = tilt ? levelOf(tilt, view, lastLevel.current) : undefined;
  useEffect(() => { lastLevel.current = level; });

  // The live checks, on a small copy of the frame
  const [answers, setAnswers] = useState<CheckAnswer[]>([]);
  useEffect(() => {
    if (test.state) return setAnswers(test.state === "ok" ? forcedAnswers("blur").map((a) => ({ id: a.id, ok: true })) : forcedAnswers(test.state));
    if (state !== "live" || checks.length === 0) return;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    // The rate adapts: when the checks average over SLOW_MS a frame, 5 a second, so a slow phone's preview stays smooth
    const pace = { avg: 0, every: CHECK_MS };
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const v = video.current;
      if (v && ctx && v.videoWidth && !document.hidden) {
        const t0 = performance.now();
        const k = CHECK_PX / Math.max(v.videoWidth, v.videoHeight);
        canvas.width = Math.round(v.videoWidth * k);
        canvas.height = Math.round(v.videoHeight * k);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        setAnswers(checks.map((c) => { try { return c.run(frame); } catch { return { id: c.id, ok: true }; } }));
        pace.every = nextPace(pace, performance.now() - t0);
      }
      timer = setTimeout(tick, pace.every);
    };
    timer = setTimeout(tick, pace.every);
    return () => clearTimeout(timer);
  }, [state, checks, test.state]);

  const all: CheckAnswer[] = [...answers];
  if (shaking !== undefined) all.push(shakeCounts(shaking, answers.find((a) => a.id === "blur")) ? { id: "shake", ok: false, tip: SHAKE_TIP } : { id: "shake", ok: true });
  if (level) all.push({ id: "angle", ok: level.atAngle, tip: level.atAngle ? undefined : level.tip }, { id: "level", ok: level.straight, tip: level.straight ? undefined : level.tip });
  if (denied) all.push({ id: "motion", ok: false, tip: MOTION_TIP });
  const picked = pickTip(all);
  // A photo that couldn't be saved says so, loud, over any tip
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);
  const tip = notice ?? picked.tip;
  const loud = !!notice || picked.loud;
  const right = state === "live" && picked.ready;
  // A quiet hint fades after a while unchanged, so it's not noise; a loud one stays while it's true
  const [faded, setFaded] = useState<string>();
  useEffect(() => {
    if (!tip || loud) return;
    const t = setTimeout(() => setFaded(tip), QUIET_MS);
    return () => clearTimeout(t);
  }, [tip, loud]);
  const showTip = tip && (loud || faded !== tip);
  const tipInStrip = upright && !loud;
  // Ready after a short hold of all-right
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!right) return setReady(false);
    const t = setTimeout(() => {
      setReady(true);
      navigator.vibrate?.(30);
    }, READY_MS);
    return () => clearTimeout(t);
  }, [right]);

  // One photo at a time: a second tap while the first is being saved does nothing
  const saving = useRef(false);
  const take = () => {
    if (saving.current) return;
    // How the phone was turning at the shutter, for tuning the shake limits on real phones: the console only, never sent
    const turning = atShutter();
    if (turning) console.info("[camera] turning at the shutter, deg/s:", turning);
    const v = video.current;
    if (!v || !v.videoWidth || state !== "live") return;
    saving.current = true;
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    const { videoWidth: w, videoHeight: h } = v;
    const done = (blob: Blob | null) => {
      saving.current = false;
      if (!blob) return setNotice(SAVE_TIP);
      setNotice(undefined);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      onPhoto(new File([blob], `camera-${stamp}.jpg`, { type: "image/jpeg" }));
      setTaken((n) => n + 1);
      if (!multiple) onClose();
    };
    // Short of memory, a phone may give no photo at full size: once more at half the size, then say so
    toJpeg(grab(v, w, h), (blob) => (blob ? done(blob) : toJpeg(grab(v, Math.round(w / 2), Math.round(h / 2)), done)));
  };

  useEffect(() => { keys.current = { take, onClose }; });

  // Above everything else on the page (toasts, sheets, notes), at the end of the page so nothing later covers it
  return createPortal(
    <div className="cam-layer">
    {/* A phone: the whole screen. A computer: a large window over the page */}
    <div aria-hidden="true" className="fixed inset-0 hidden desk:block bg-paper/80" onClick={onClose} />
    <div role="dialog" aria-modal="true" aria-label={title ? `Camera: ${title}` : "Camera"}
      className="fixed inset-0 flex flex-col bg-paper text-ink safe-top safe-bottom safe-x desk:inset-x-[max(2rem,calc((100vw-64rem)/2))] desk:inset-y-8 desk:rounded-2xl desk:border desk:border-line desk:bg-panel desk:shadow-2xl land:grid land:grid-cols-[1fr_auto] land:grid-rows-[auto_1fr]">
      {/* A phone held sideways: the picture takes the height, the shutter goes to a column on the right */}
      <div className="flex items-center gap-3 px-3 py-2 land:col-start-1 land:row-start-1 land:py-0.5">
        <IconButton icon="close" label="Close camera" onClick={onClose} />
        <div className="min-w-0 flex-1">
          {title && <p className="truncate font-semibold">{title}</p>}
          {view && <p className="truncate text-sm text-muted">{VIEW_NAME[view]}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          {/* The level's numbers, here so they never cover the picture or its box; the arrow says which way to go */}
          {state === "live" && level && (
            <p aria-label={`Tilt ${Math.round(level.tilt.roll)} degrees, angle ${Math.round(level.tilt.pitch)} degrees`}
              className={`whitespace-nowrap rounded-full bg-raised px-3 py-1 text-sm tabular-nums ${level.straight && level.atAngle ? "text-accent" : "text-ink"}`}>
              {turnArrow(level, view) && <span aria-hidden="true" className="mr-1 font-semibold">{turnArrow(level, view)}</span>}
              {view !== "top" && <>Level {Math.abs(Math.round(level.tilt.roll))}° · </>}Angle {Math.round(level.tilt.pitch)}°
            </p>
          )}
          {multiple && taken > 0 && <p role="status" className="text-sm text-muted">{taken === 1 ? "1 photo" : `${taken} photos`}</p>}
        </div>
      </div>

      {/* Its height kept while a hint comes and goes, so the picture doesn't jump */}
      {upright && state === "live" && (
        <div className="flex h-8 shrink-0 items-center justify-center px-3">
          {showTip && tipInStrip && <p role="status" aria-live="polite" key={tip} className="cam-tip truncate whitespace-nowrap text-sm text-muted">{tip}</p>}
        </div>
      )}

      <div ref={stage} className="relative flex-1 min-h-0 flex items-center justify-center bg-black land:col-start-1 land:row-start-2">
        {/* The frame is the picture as shown, so the guides match the photo that's saved */}
        <div data-camera-picture className="relative" style={shown ? { width: shown.width, height: shown.height } : { width: "100%", height: "100%" }}>
          <video ref={video} playsInline muted className="absolute inset-0 size-full object-contain" />
          {state === "live" && <Overlay level={level} ready={ready} />}
          {flash && <div aria-hidden="true" className="absolute inset-0 bg-ink/70" />}
          {caps && state === "live" && (
            <pre data-camera-caps className="absolute inset-x-2 bottom-2 overflow-auto whitespace-pre-wrap rounded-lg bg-toast/85 p-2 text-[11px] leading-snug text-ink">{caps.join("\n")}</pre>
          )}
          {state === "live" && showTip && !tipInStrip && (
            // Quiet hints: one line at the very top, over the edge of the picture rather than the item
            <p role="status" aria-live="polite" key={tip} className={`cam-tip absolute left-1/2 -translate-x-1/2 max-w-[94%] rounded-full text-center ${loud ? "top-3 bg-toast/95 px-4 py-2 text-[16px] font-semibold text-warn ring-1 ring-warn/60" : "top-2 truncate whitespace-nowrap bg-toast/75 px-3 py-1 text-sm text-ink"}`}>{tip}</p>
          )}
          {state === "starting" && <p role="status" className="absolute inset-0 flex items-center justify-center text-muted">Starting the camera…</p>}
          {state === "paused" && <p role="status" className="absolute inset-0 flex items-center justify-center text-muted">Camera paused</p>}
          {state === "tap" && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <Button kind="primary" icon="camera" className="min-h-13" onClick={startTapped}>Start the camera</Button>
            </div>
          )}
          {(state === "none" || state === "slow") && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
              <p>{state === "slow" ? "The camera hasn't started." : "The camera isn't available here, or it wasn't allowed."}</p>
              <Button kind="primary" icon="camera" className="min-h-13" onClick={() => { onFallback(); onClose(); }}>Use your phone's camera or a photo</Button>
              <Button className="min-h-11" onClick={() => { onPick(); onClose(); }}>Pick a photo</Button>
              {typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && <Button className="min-h-11" onClick={tryAgain}>Try again</Button>}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 pt-4 pb-4 pointer-coarse:gap-3 pointer-coarse:pb-8 land:col-start-2 land:row-span-2 land:row-start-1 land:grid-cols-1 land:grid-rows-[1fr_auto_1fr] land:justify-items-center land:px-3 land:py-2">
        <div className="justify-self-end land:justify-self-center land:self-end">{ask && state === "live" && <Button className="min-h-11" onClick={ask}>Show the level</Button>}</div>
        <div className="relative flex items-center gap-3">
          <button type="button" aria-label={ready ? "Take photo, ready" : "Take photo"} disabled={state !== "live"} onClick={take}
            className={`size-18 shrink-0 rounded-full border-4 outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-paper disabled:opacity-40 ${ready ? "cam-ready border-accent bg-accent" : "border-ink bg-ink/90"}`} />
          {/* The word by the shutter: Ready when all is right; on a computer it says what the button does, and its key */}
          <p aria-hidden="true" className={`w-24 text-sm pointer-coarse:absolute pointer-coarse:top-full pointer-coarse:left-1/2 pointer-coarse:mt-1 pointer-coarse:w-auto pointer-coarse:-translate-x-1/2 pointer-coarse:whitespace-nowrap ${ready ? "font-semibold text-accent" : "text-muted pointer-coarse:invisible"}`}>
            {ready ? "Ready" : <>Take photo<span className="block text-xs">Space</span></>}
          </p>
        </div>
        <div className="justify-self-start land:justify-self-center land:self-start land:pt-6">{state === "live" && <Button className="min-h-11 whitespace-nowrap" onClick={() => { onPick(); if (!multiple) onClose(); }}>Pick a photo</Button>}</div>
      </div>
    </div>
    </div>,
    document.body,
  );
}

/** Which way to move: aim (↑ ↓) before the horizon (↺ ↻), as the tip says; none when both are right. */
export function turnArrow(level: Level, view?: View): string | undefined {
  if (!level.atAngle && view) return view === "top" ? "↓" : level.tilt.pitch - PITCH[view] > 0 ? "↑" : "↓";
  if (!level.straight) return level.tilt.roll > 0 ? "↺" : "↻";
  return undefined;
}

/** The largest box of the picture's shape inside the room (object-fit: contain). */
export function fitBox(picture?: { width: number; height: number }, room?: { width: number; height: number }) {
  if (!picture?.width || !picture.height || !room?.width || !room.height) return undefined;
  const k = Math.min(room.width / picture.width, room.height / picture.height);
  return { width: Math.floor(picture.width * k), height: Math.floor(picture.height * k) };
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

/** Whether a media query matches, live. */
function useMatch(query: string): boolean {
  const get = () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const change = () => setOn(m.matches);
    change();
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, [query]);
  return on;
}
