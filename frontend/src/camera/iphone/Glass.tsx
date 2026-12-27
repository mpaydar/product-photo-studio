import { WHOLE_PHOTO, type Box } from "../box";
import { glassCorners, type GlassLevel } from "../glass";

/** Each word's arrow; a turn has a turning one. */
const WAYS = { "Tilt down": "M8 2.500v11M3.500 9L8 13.500 12.500 9", "Tilt up": "M8 13.500v-11M3.500 7L8 2.500 12.500 7", "Turn left": "M2.500 3v4h4M2.900 7a5.500 5.500 0 1 1 .8 4.500", "Turn right": "M13.500 3v4h-4M13.100 7a5.500 5.500 0 1 0-.8 4.500" } as const;

/** Half the room a word needs, in px, so it stays whole on the picture. */
const WORD = { x: 68, y: 24 };
const within = (n: number, spare: number, most: number) => Math.min(most - spare, Math.max(spare, n));

/**
 * The glass over the camera's picture (glass.ts): leaning, with one word on the edge that comes nearer; gone into the
 * box when right. The whole box is green only with the shutter, once every check says so. `low`: something else is
 * said at the top of the picture, so the word goes to the lower edge.
 */
export function Glass({ level, box = WHOLE_PHOTO, size, ready, low }: { level: GlassLevel; box?: Box; size: { width: number; height: number }; ready: boolean; low: boolean }) {
  const at = { x: box.x * size.width, y: box.y * size.height, w: box.w * size.width, h: box.h * size.height };
  const off = !!level.tip;
  const corners = glassCorners(at, level.lean, level.turn), points = corners.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const [a, b] = level.lean < 0 || low ? [corners[3], corners[2]] : [corners[0], corners[1]];
  return (
    <div aria-hidden="true" data-glass={off ? "off" : "flush"} className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg className="absolute inset-0 size-full" fill="none" strokeLinejoin="round">
        {off && <polygon points={points} className="fill-ink/12 stroke-paper/70" strokeWidth="5.5" />}
        {off && <polygon points={points} className="stroke-ink" strokeWidth="3" />}
        {!off && ready && ["stroke-paper/70 [stroke-width:5.5]", "stroke-accent [stroke-width:3.5]"].map((c) => <rect key={c} x={at.x} y={at.y} width={at.w} height={at.h} rx="12" className={c} />)}
      </svg>
      {level.tip && (
        <p data-word="" style={{ left: `${within((a.x + b.x) / 2, WORD.x, size.width).toFixed(1)}px`, top: `${within((a.y + b.y) / 2, WORD.y, size.height).toFixed(1)}px` }}
          className="cam-word absolute flex h-8 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-ink pr-3.5 pl-2.5 text-[15px] font-bold text-accent-ink">
          <svg viewBox="0 0 16 16" className="size-4 stroke-current" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={WAYS[level.tip]} /></svg>
          {level.tip}
        </p>
      )}
    </div>
  );
}
