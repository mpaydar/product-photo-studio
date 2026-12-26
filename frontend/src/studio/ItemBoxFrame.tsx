/** A rounded corner mark, as over the camera (Guides): `x`, `y` say which way is in; `arm` is its length in px. */
const corner = (x: 1 | -1, y: 1 | -1, arm: number) => {
  const round = Math.min(12, arm);
  return `M0 ${arm * y}V${round * y}Q0 0 ${round * x} 0H${arm * x}`;
};
const CORNERS = [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const;

/**
 * The box around the item on the stage, in the stage's px: the camera's corners, a thin line between them to pull a
 * side by, and what doesn't count as the item dimmed. Only drawn: the stage does the dragging.
 */
export function ItemBoxFrame({ at }: { at: { left: number; top: number; width: number; height: number } }) {
  const arm = Math.min(28, at.width / 2, at.height / 2);
  const marks = CORNERS.map(([x, y]) => ({ x: x > 0 ? 0 : at.width, y: y > 0 ? 0 : at.height, d: corner(x, y, arm) }));
  return (
    <div aria-hidden data-item-box className="absolute pointer-events-none rounded-xl border border-ink/60" style={{ left: at.left, top: at.top, width: at.width, height: at.height, boxShadow: "0 0 0 9999px color-mix(in srgb, var(--color-paper) 45%, transparent)" }}>
      <svg className="absolute -inset-px overflow-visible" width={at.width} height={at.height} fill="none" strokeLinecap="round">
        {marks.map((m) => (
          <g key={m.d} data-corner transform={`translate(${m.x} ${m.y})`}>
            <path d={m.d} className="stroke-paper/70" strokeWidth="5.5" />
            <path d={m.d} className="stroke-ink" strokeWidth="3.5" />
          </g>
        ))}
      </svg>
    </div>
  );
}
