import { useEffect, useMemo, useRef, useState } from "react";
import { Button, IconButton } from "../studio/ui";
import { forcedAnswers, readCamTest } from "./camtest";
import { pickTip, type CheckAnswer, type ShotCheck } from "./checks";
import { levelOf, VIEW_NAME, type Level, type View } from "./level";
import { Overlay } from "./Overlay";
import { CHECK_MS, CHECK_PX, nextPace, shotChecks } from "./shotChecks";
import { useLevel } from "./useLevel";

// The checks' frame: CHECK_PX (320) on its long side, where the thresholds hold; the rate in nextPace
/** Ready only once everything has been right this long, so it doesn't blink. */
const READY_MS = 300;

/**
 * The camera, in the page: the rear camera with a thirds grid, a box the item should fill, a level and the angle
 * the shot asks for, and one tip at a time. Capture always works (warn, never block). Without a camera, or when
 * it isn't allowed, the seller picks a photo or uses the phone's own camera instead.
 */
export function CameraScreen({ title, view, checks: given, multiple = false, onPhoto, onFallback, onClose }: {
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
  onClose: () => void;
}) {
  const test = useMemo(() => readCamTest(), []);
  const checks = useMemo(() => given ?? shotChecks(), [given]);
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"starting" | "live" | "none">("starting");
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [flash, setFlash] = useState(false);
  const [taken, setTaken] = useState(0);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let gone = false;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      setState("none");
      return;
    }
    media.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false })
      .then(async (s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current;
        if (!v) return;
        v.srcObject = s;
        await v.play().catch(() => undefined);
        setSize({ width: v.videoWidth, height: v.videoHeight });
        setState("live");
      })
      .catch(() => setState("none"));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  // The phone turned: the picture's shape changed
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const on = () => v.videoWidth && setSize({ width: v.videoWidth, height: v.videoHeight });
    v.addEventListener("resize", on);
    return () => v.removeEventListener("resize", on);
  }, []);

  const { tilt, ask } = useLevel(test);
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
  if (level) all.push({ id: "angle", ok: level.atAngle, tip: level.atAngle ? undefined : level.tip }, { id: "level", ok: level.straight, tip: level.straight ? undefined : level.tip });
  const { tip, ready: right } = pickTip(all);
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

  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      onPhoto(new File([blob], `camera-${stamp}.jpg`, { type: "image/jpeg" }));
      setTaken((n) => n + 1);
      if (!multiple) onClose();
    }, "image/jpeg", 0.92);
  };

  return (
    <>
    {/* A phone: the whole screen. A computer: a large window over the page */}
    <div aria-hidden="true" className="fixed inset-0 z-50 hidden lg:block bg-paper/80" onClick={onClose} />
    <div role="dialog" aria-modal="true" aria-label={title ? `Camera: ${title}` : "Camera"}
      className="fixed inset-0 z-50 flex flex-col bg-paper text-ink safe-top safe-bottom lg:inset-x-[max(2rem,calc((100vw-64rem)/2))] lg:inset-y-8 lg:rounded-2xl lg:border lg:border-line lg:bg-panel lg:shadow-2xl">
      <div className="flex items-center gap-3 px-3 py-2">
        <IconButton icon="close" label="Close camera" onClick={onClose} />
        <div className="min-w-0 flex-1">
          {title && <p className="truncate font-semibold">{title}</p>}
          {view && <p className="truncate text-sm text-muted">{VIEW_NAME[view]}</p>}
        </div>
        {multiple && taken > 0 && <p role="status" className="text-sm text-muted">{taken === 1 ? "1 photo" : `${taken} photos`}</p>}
      </div>

      <div className="relative flex-1 min-h-0 flex items-center justify-center">
        {/* The frame keeps the picture's own shape, so the guides match the photo that's saved */}
        <div className="relative max-h-full max-w-full" style={size ? { aspectRatio: `${size.width} / ${size.height}`, height: "100%" } : { height: "100%", aspectRatio: "3 / 4" }}>
          <video ref={video} playsInline muted className="absolute inset-0 size-full object-contain bg-black" />
          {state === "live" && <Overlay level={level} ready={ready} />}
          {flash && <div aria-hidden="true" className="absolute inset-0 bg-ink/70" />}
          {state === "live" && tip && (
            <p role="status" aria-live="polite" key={tip} className="cam-tip absolute top-3 left-1/2 -translate-x-1/2 max-w-[90%] rounded-full bg-toast/85 px-4 py-2 text-center text-[15px] font-semibold">{tip}</p>
          )}
          {state === "live" && level && (
            <p aria-label={`Tilt ${Math.round(level.tilt.roll)} degrees, angle ${Math.round(level.tilt.pitch)} degrees`}
              className={`absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-toast/85 px-3 py-1 text-sm tabular-nums ${level.straight && level.atAngle ? "text-accent" : "text-ink"}`}>
              {view !== "top" && <>Level {Math.abs(Math.round(level.tilt.roll))}° · </>}Angle {Math.round(level.tilt.pitch)}°
            </p>
          )}
          {state === "starting" && <p role="status" className="absolute inset-0 flex items-center justify-center text-muted">Starting the camera…</p>}
          {state === "none" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
              <p>The camera isn't available here, or it wasn't allowed.</p>
              <Button kind="primary" icon="camera" className="min-h-13" onClick={() => { onFallback(); onClose(); }}>Use your phone's camera or a photo</Button>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-center gap-6 px-4 py-4">
        {ask && state === "live" && <Button className="min-h-11" onClick={ask}>Show the level</Button>}
        <button type="button" aria-label={ready ? "Take photo, ready" : "Take photo"} disabled={state !== "live"} onClick={take}
          className={`size-18 shrink-0 rounded-full border-4 outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-paper disabled:opacity-40 ${ready ? "cam-ready border-accent bg-accent" : "border-ink bg-ink/90"}`} />
        {state === "live" && <Button className="min-h-11" onClick={() => { onFallback(); if (!multiple) onClose(); }}>Pick a photo</Button>}
      </div>
    </div>
    </>
  );
}
