import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CameraSource, Distance } from "../source";
import { NEAR_TIP, nearAfter, type CheckAnswer, type NearState } from "../checks";
import { zoomKeepingLidar } from "./lidarZoom";
import { BY_HAND, distanceOf, pickByHand, shotText, useByHand } from "./shots";

const POLL_MS = 250;
const LIDAR = "studio.lidar";

const Small = ({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-label={label} aria-pressed={on} onClick={onClick}
    className={`h-11 min-w-11 shrink-0 rounded-full px-2 text-sm font-semibold tabular-nums outline-none focus-visible:ring-2 ring-accent ${on ? "bg-accent text-accent-ink" : "bg-raised text-ink"}`}>
    {children}
  </button>
);

/**
 * The iPhone trial's distance test: how far the item is, measured by LiDAR or picked by hand, and 1x or 2x. A row of its
 * own beside the picture, never over it. It decides nothing about the shutter. `onFree`: switching LiDAR let go of a held focus.
 * `aside`: the box is away from the middle, where LiDAR measures, so its distance isn't the item's and isn't claimed.
 * `onNear`: whether the item is far enough for the lens, as measured; undefined without a measurement.
 */
export function DistanceStrip({ source, running, aside = false, onFree, onNear, className }: { source: CameraSource; running: number | undefined; aside?: boolean; onFree: () => void; onNear: (near: CheckAnswer | undefined) => void; className: string }) {
  const [now, setNow] = useState<Distance>();
  const hand = useByHand((s) => s.cm);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const lost = useRef(false);
  const free = useRef(onFree), tell = useRef(onNear), nearState = useRef<NearState>(undefined);
  useEffect(() => { free.current = onFree; tell.current = onNear; });
  // Told only when it changes: undefined, near or far enough
  const [near, setNear] = useState<boolean>();
  useEffect(() => {
    nearState.current = nearAfter(nearState.current, aside ? undefined : now, performance.now());
    setNear(nearState.current?.near);
  }, [now, aside]);
  useEffect(() => tell.current(near === undefined ? undefined : near ? { id: "near", ok: false, tip: NEAR_TIP } : { id: "near", ok: true }), [near]);
  useEffect(() => () => tell.current(undefined), []);

  useEffect(() => {
    let over = false, timer: ReturnType<typeof setTimeout>, asked = false;
    lost.current = false;
    const look = async () => {
      if (document.hidden) return void (timer = setTimeout(() => void look(), POLL_MS * 4));
      const d = await source.distance?.();
      if (over) return;
      setNow(d);
      // On by itself once each time the camera starts, unless switched off, or the app ended the last time it was
      if (d?.available && !asked) {
        asked = true;
        if (!d.on && !d.failed && localStorage.getItem(LIDAR) !== "off" && (await source.measureDistance?.(true)) && !over) free.current();
      }
      if (!over) timer = setTimeout(() => void look(), POLL_MS);
    };
    if (running !== undefined) void look();
    return () => {
      over = true;
      clearTimeout(timer);
      setNow(undefined);
    };
  }, [source, running]);

  const act = async (f: () => Promise<unknown> | undefined) => {
    if (busy) return;
    setBusy(true);
    await f();
    const d = await source.distance?.();
    if (d?.on !== now?.on) onFree();
    setNow(d);
    setBusy(false);
  };
  const pick = (cm: number | undefined) => {
    pickByHand(cm);
    setOpen(false);
  };
  if (!now) return <div className={`h-13 shrink-0 ${className}`} />;
  const measured = now.metres === undefined || aside ? null : now.metres * 100;
  const text = shotText({ ...distanceOf(measured, hand ?? null), zoom: now.zoom ?? null }, aside && now.on);
  return (
    <div data-distance className={`flex h-13 shrink-0 items-center justify-center gap-1.5 px-2 ${className}`}>
      {open ? (
        <>
          {BY_HAND.map((cm) => <Small key={cm} on={hand === cm} label={`${cm} cm from the item's front edge`} onClick={() => pick(cm)}>{cm}</Small>)}
          <Small on={hand === undefined} label="No distance by hand" onClick={() => pick(undefined)}>None</Small>
        </>
      ) : (
        <>
          <button type="button" onClick={() => setOpen(true)} aria-label={`${text}. Pick the distance by hand`}
            className="min-h-11 min-w-0 flex-1 rounded-control px-1 text-left text-sm leading-tight tabular-nums text-ink outline-none focus-visible:ring-2 ring-accent">
            {text} <span aria-hidden="true" className="text-muted">▾</span>
          </button>
          {now.available && (
            <Small on={now.on} label={now.on ? "Stop measuring with LiDAR" : "Measure with LiDAR"} onClick={() => void act(() => {
              lost.current = false;
              localStorage.setItem(LIDAR, now.on ? "off" : "on");
              return source.measureDistance?.(!now.on);
            })}>LiDAR</Small>
          )}
          {[1, 2].map((x) => <Small key={x} on={now.zoom === x} label={`Zoom ${x}x`} onClick={() => void act(() => zoomKeepingLidar(source, x, now.on, lost))}>{x}x</Small>)}
        </>
      )}
    </div>
  );
}
