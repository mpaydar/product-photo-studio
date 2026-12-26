import { CAMERA_BOX, WHOLE_PHOTO, type Box } from "./box";
import { Guides } from "./Guides";
import { PITCH, type Level } from "./level";

/**
 * The guides over the camera: the grid, the centre and the fill box (Guides), and the level. Thin light lines on a
 * soft dark edge, so they read over any background. Green where it's right. `only`: the box chooses the
 * item, so what's around it is dimmed and it has its whole outline. `whole`: the seller switched the box off.
 */
export function Overlay({ level, ready, soft, only, whole = false }: { level?: Level; ready: boolean; soft?: boolean; only?: Box; whole?: boolean }) {
  const straight = level && level.straight && level.atAngle;
  const bubble = level?.bubble;
  // Without an angle to aim for, any is fine, but a bubble outside its ring is never green
  const centred = level?.target === undefined ? !!level && level.tilt.pitch >= PITCH.top - 3 : straight;
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      {only && (
        <div className="absolute inset-0 overflow-hidden">
          <div data-camera-box="" className="absolute rounded-xl border border-ink/60 shadow-[0_0_0_100vmax_color-mix(in_srgb,var(--color-paper)_45%,transparent)]" style={{ left: `${only.x * 100}%`, top: `${only.y * 100}%`, width: `${only.w * 100}%`, height: `${only.h * 100}%` }} />
        </div>
      )}
      <Guides box={only ?? (whole ? WHOLE_PHOTO : CAMERA_BOX)} ready={ready} soft={soft} />
      {level && !bubble && (
        // The horizon: turns with the phone; level when it lines up with the marks. Open in the middle, for the cross
        <>
          <Sides className="h-px bg-ink/70" />
          <Sides className={`h-0.5 ${straight ? "bg-accent" : soft ? "bg-warn" : "bg-ink"}`} inner turn={-level.tilt.roll} />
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
