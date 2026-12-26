import type { Box } from "./box";

/**
 * Every line has a soft dark edge: the light line shows on dark, the edge on white. The grid's is thinner and softer,
 * so the box and the cross stay the first thing seen.
 */
const EDGE = "stroke-paper/70";
const GRID_EDGE = "stroke-paper/55";
const TURNS = "transition-[stroke] duration-150 motion-reduce:transition-none";
/** The fill box's rounded corner marks, in px, so they keep their shape whatever the picture's; `x`, `y`: which way in. */
const corner = (x: 1 | -1, y: 1 | -1) => `M0 ${28 * y}V${12 * y}Q0 0 ${12 * x} 0H${28 * x}`;

/**
 * The still guides over the camera: thirds, a small cross in the middle and the corners of the box the item should
 * fill. The cross and the corners turn green when the shot is ready; the grid
 * never does, so the green stands out. `soft` (the iPhone app) makes the grid barely there and leaves the cross out, so
 * the corners and the level line stand alone. Lines only: the camera's picture may be behind the page, not in it.
 */
export function Guides({ box: at, ready, soft = false }: { box: Box; ready: boolean; soft?: boolean }) {
  const [left, right, top, bottom] = [at.x, at.x + at.w, at.y, at.y + at.h].map((n) => `${n * 100}%`);
  const tone = `${ready ? "stroke-accent" : "stroke-ink"} ${TURNS}`;
  const grid = ["33.333%", "66.667%"].map((at) => (
    <g key={at}>
      <line x1={at} x2={at} y1="0" y2="100%" />
      <line x1="0" x2="100%" y1={at} y2={at} />
    </g>
  ));
  const cross = <svg x="50%" y="50%" overflow="visible"><path d="M-9 0H9M0 -9V9" /></svg>;
  const box = (
    <>
      <svg x={left} y={top} overflow="visible"><path d={corner(1, 1)} /></svg>
      <svg x={right} y={top} overflow="visible"><path d={corner(-1, 1)} /></svg>
      <svg x={left} y={bottom} overflow="visible"><path d={corner(1, -1)} /></svg>
      <svg x={right} y={bottom} overflow="visible"><path d={corner(-1, -1)} /></svg>
    </>
  );
  return (
    <svg className="absolute inset-0 size-full" fill="none" strokeLinecap="round">
      <g className={soft ? "stroke-paper/20" : GRID_EDGE} strokeWidth="2">{grid}</g>
      <g className={soft ? "stroke-ink/35" : "stroke-ink/70"} strokeWidth="1">{grid}</g>
      {!soft && <g className={EDGE} strokeWidth="3.5">{cross}</g>}
      {!soft && <g className={tone} strokeWidth="1.5">{cross}</g>}
      <g className={EDGE} strokeWidth={soft ? 5.5 : 4.5}>{box}</g>
      <g className={tone} strokeWidth={soft ? 3.5 : 2.5}>{box}</g>
    </svg>
  );
}
