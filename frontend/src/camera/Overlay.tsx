import { bubbleOf, type Level } from "./level";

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
  const bubble = level?.flat ? bubbleOf(level.tilt) : undefined;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" fill="none">
        <path d={grid} className="stroke-paper/35" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        <path d={grid} className={`${tone} opacity-70`} strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={corners} className="stroke-paper/40" strokeWidth="5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <path d={corners} className={tone} strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {level && !level.flat && (
        // The horizon: turns with the phone; level when it lines up with the marks
        <>
          <div className="absolute top-1/2 left-[10%] right-[10%] h-0 border-t border-dashed border-ink/40" />
          <div className="absolute top-1/2 left-[22%] right-[22%] h-0.5 -mt-px rounded-full shadow-[0_0_0_1px_var(--color-paper)]"
            style={{ transform: `rotate(${-level.off}deg)`, background: straight ? "var(--color-accent)" : "var(--color-ink)" }} />
        </>
      )}
      {bubble && (
        // Straight down: a bubble that sits in the ring when flat, and moves to the side that's too high
        <>
          <div className="absolute top-1/2 left-1/2 size-12 -mt-6 -ml-6 rounded-full border-2 border-ink/70" />
          <div data-bubble="" className={`absolute top-1/2 left-1/2 size-5 -mt-2.5 -ml-2.5 rounded-full ${straight ? "bg-accent" : "bg-ink"}`}
            style={{ transform: `translate(${bubble.x * 4}px, ${bubble.y * 4}px)` }} />
        </>
      )}
    </div>
  );
}
