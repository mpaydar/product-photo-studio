import { Guides } from "./Guides";
import type { Level } from "./level";

/** The box the item should fill: about 60% of the picture, with room on every side. */
export const FILL = 0.78;

/**
 * The guides over the camera: the grid, the centre and the fill box (Guides), and the level. Thin light lines on a
 * soft dark edge, so they read over any background. Green where it's right.
 */
export function Overlay({ level, ready }: { level?: Level; ready: boolean }) {
  const straight = level && level.straight && level.atAngle;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <Guides fill={FILL} ready={ready} />
      {level && level.tilt.pitch < 60 && (
        // The horizon: turns with the phone; level when it lines up with the marks
        <>
          <div className="absolute top-1/2 left-[10%] right-[10%] h-0 border-t border-dashed border-ink/40" />
          <div className="absolute top-1/2 left-[22%] right-[22%] h-0.5 -mt-px rounded-full shadow-[0_0_0_1px_var(--color-paper)]"
            style={{ transform: `rotate(${-level.tilt.roll}deg)`, background: straight ? "var(--color-accent)" : "var(--color-ink)" }} />
        </>
      )}
      {level && level.tilt.pitch >= 60 && (
        // Straight down: a bubble that sits in the ring when flat
        <>
          <div className="absolute top-1/2 left-1/2 size-12 -mt-6 -ml-6 rounded-full border-2 border-ink/70" />
          <div className={`absolute top-1/2 left-1/2 size-5 -mt-2.5 -ml-2.5 rounded-full ${straight ? "bg-accent" : "bg-ink"}`}
            style={{ transform: `translate(${Math.max(-60, Math.min(60, (90 - level.tilt.pitch) * 4))}px, 0)` }} />
        </>
      )}
    </div>
  );
}
