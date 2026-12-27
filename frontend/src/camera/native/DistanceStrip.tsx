import { useState, type ReactNode } from "react";
import type { Box } from "../box";
import type { CameraSource } from "../source";
import type { CheckAnswer } from "../checks";
import { BY_HAND, distanceOf, pickByHand, shotText, useByHand } from "./shots";
import { useDistance } from "./useDistance";

const Small = ({ on, busy, label, onClick, children }: { on: boolean; busy?: boolean; label: string; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-label={label} aria-pressed={on} aria-busy={busy || undefined} onClick={onClick}
    className={`h-11 min-w-11 shrink-0 rounded-full px-2 text-sm font-semibold tabular-nums outline-none focus-visible:ring-2 ring-accent ${on ? "bg-accent text-accent-ink" : "bg-raised text-ink"} ${busy ? "ring-2 animate-pulse motion-reduce:animate-none" : ""}`}>
    {children}
  </button>
);

/**
 * The iPhone trial's distance: how far the item in the box is, measured by the phone or picked by hand, and 1x or 2x. A
 * row of its own beside the picture, never over it. It holds the shutter only while the zoom changes (`onChanging`).
 */
export function DistanceStrip({ source, running, box, taking, onChanging, onFree, onNear, className }: { source: CameraSource; running: number | undefined; box: Box | undefined; taking: boolean; onChanging: (changing: boolean) => void; onFree: () => void; onNear: (near: CheckAnswer | undefined) => void; className: string }) {
  const { now, zoomTo, wish, said, failed } = useDistance({ source, running, box, taking, onChanging, onFree, onNear });
  const hand = useByHand((s) => s.cm);
  const [open, setOpen] = useState(false);
  const pick = (cm: number | undefined) => {
    pickByHand(cm);
    setOpen(false);
  };
  if (!now) return <div className={`h-13 shrink-0 ${className}`} />;
  const measured = now.metres === undefined ? null : now.metres * 100;
  const text = shotText({ ...distanceOf(measured, hand ?? null), zoom: now.zoom ?? null });
  return (
    <div data-distance className={`flex h-13 shrink-0 items-center justify-center gap-1.5 px-2 ${className}`}>
      {open ? (
        <>
          {BY_HAND.map((cm) => <Small key={cm} on={hand === cm} label={`${cm} cm from the item's front edge`} onClick={() => pick(cm)}>{cm}</Small>)}
          <Small on={hand === undefined} label="No distance by hand" onClick={() => pick(undefined)}>None</Small>
        </>
      ) : (
        <>
          {said ? <p role="status" className={`min-w-0 flex-1 px-1 text-sm leading-tight ${failed ? "text-warn" : "text-ink"}`}>{said}</p> : <button type="button" onClick={() => setOpen(true)} aria-label={`${text}. Pick the distance by hand`}
            className="min-h-11 min-w-0 flex-1 rounded-control px-1 text-left text-sm leading-tight tabular-nums text-ink outline-none focus-visible:ring-2 ring-accent">
            {text} <span aria-hidden="true" className="text-muted">▾</span>
          </button>}
          {[1, 2].map((x) => <Small key={x} on={now.zoom === x} busy={wish === x && now.zoom !== x} label={`Zoom ${x}x`} onClick={() => void zoomTo(x)}>{x}x</Small>)}
        </>
      )}
    </div>
  );
}
