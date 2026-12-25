import { PITCH, type Level } from "./level";

/** The box the item should fill: about 60% of the picture, with room on every side. */
export const FILL = 0.78;

/**
 * The guides over the camera: a thirds grid, the fill box's corners and the horizon. Thin light lines on a soft
 * dark edge, so they read over any background (Arshia styles them). Green where it's right.
 */
export function Overlay({ level, ready }: { level?: Level; ready: boolean }) {
  const m = ((1 - FILL) / 2) * 100;
  const c = 6; // the corner marks' length, in percent
  const corners = [
    `M${m} ${m + c}V${m}H${m + c}`, `M${100 - m - c} ${m}H${100 - m}V${m + c}`,
    `M${m} ${100 - m - c}V${100 - m}H${m + c}`, `M${100 - m - c} ${100 - m}H${100 - m}V${100 - m - c}`,
  ].join("");
  const grid = "M33.333 0V100M66.667 0V100M0 33.333H100M0 66.667H100";
  const tone = ready ? "stroke-accent" : "stroke-ink";
  const straight = level && level.straight && level.atAngle;
  const bubble = level?.bubble;
  // Without an angle to aim for, any is fine, but a bubble outside its ring is never green
  const centred = level?.target === undefined ? !!level && level.tilt.pitch >= PITCH.top - 3 : straight;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" fill="none">
        <path d={grid} className="stroke-paper/35" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        <path d={grid} className={`${tone} opacity-70`} strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={corners} className="stroke-paper/40" strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <path d={corners} className={tone} strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {level && !bubble && (
        // The horizon: turns with the phone; level when it lines up with the marks. Open in the middle, for the cross
        <>
          <Sides className="h-px bg-ink/70" />
          <Sides className={`h-0.5 ${straight ? "bg-accent" : "bg-ink"}`} inner turn={-level.tilt.roll} />
        </>
      )}
      {bubble && (
        // Straight down: a bubble that sits in the ring when flat, and moves to the side that's too high
        <>
          <div className={`absolute top-1/2 left-1/2 size-12 -mt-6 -ml-6 rounded-full border border-ink/70 ${EDGE}`} />
          <div data-bubble="" className={`absolute top-1/2 left-1/2 size-5 -mt-2.5 -ml-2.5 rounded-full transition-colors duration-150 ${EDGE} ${centred ? "bg-accent" : "bg-ink"}`}
            style={{ transform: `translate(${bubble.x * 4}px, ${bubble.y * 4}px)` }} />
        </>
      )}
    </div>
  );
}

/** The soft dark edge that keeps a light line readable on white. */
const EDGE = "shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-paper)_70%,transparent)]";

/** A line through the middle in two halves, 16 px free on each side of it. */
function Sides({ className, inner = false, turn = 0 }: { className: string; inner?: boolean; turn?: number }) {
  return (
    <div className={`absolute top-1/2 flex -translate-y-1/2 items-center gap-8 ${inner ? "inset-x-[22%]" : "inset-x-[10%]"}`} style={{ rotate: `${turn}deg` }}>
      {[0, 1].map((k) => <span key={k} className={`flex-1 rounded-full transition-colors duration-150 ${EDGE} ${className}`} />)}
    </div>
  );
}
