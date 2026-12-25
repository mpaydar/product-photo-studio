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
 * fill (`fill`: its share of each side). The cross and the corners turn green when the shot is ready; the grid
 * never does, so the green stands out. Lines only: the camera's picture may be behind the page, not in it.
 */
export function Guides({ fill, ready }: { fill: number; ready: boolean }) {
  const near = `${(1 - fill) * 50}%`;
  const far = `${(1 + fill) * 50}%`;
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
      <svg x={near} y={near} overflow="visible"><path d={corner(1, 1)} /></svg>
      <svg x={far} y={near} overflow="visible"><path d={corner(-1, 1)} /></svg>
      <svg x={near} y={far} overflow="visible"><path d={corner(1, -1)} /></svg>
      <svg x={far} y={far} overflow="visible"><path d={corner(-1, -1)} /></svg>
    </>
  );
  return (
    <svg className="absolute inset-0 size-full" fill="none" strokeLinecap="round">
      <g className={GRID_EDGE} strokeWidth="2">{grid}</g>
      <g className="stroke-ink/70" strokeWidth="1">{grid}</g>
      <g className={EDGE} strokeWidth="3.5">{cross}</g>
      <g className={tone} strokeWidth="1.5">{cross}</g>
      <g className={EDGE} strokeWidth="4.5">{box}</g>
      <g className={tone} strokeWidth="2.5">{box}</g>
    </svg>
  );
}
