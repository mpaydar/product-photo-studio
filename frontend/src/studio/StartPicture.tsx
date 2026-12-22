import { useState } from "react";
// Both pictures are optional, so the app also builds without them. The comparison shows only when the real
// cutout has been made, so it never shows an invented result
const [before] = Object.values(
  import.meta.glob<string>("./start/headphones.jpg", { eager: true, query: "?url", import: "default" }),
);
const [cutout] = Object.values(
  import.meta.glob<string>("./start/headphones-cutout.webp", { eager: true, query: "?url", import: "default" }),
);

export const hasStartPicture = before !== undefined && cutout !== undefined;

/** One used item before and after, with a divider to drag. */
export function StartPicture({ className = "" }: { className?: string }) {
  const [position, setPosition] = useState(50);
  if (!hasStartPicture) return null;
  return (
    <figure aria-label="Used headphones on a desk, before and after the background is removed" className={`relative aspect-[3/2] rounded-sheet overflow-hidden select-none ${className}`}>
      <img src={before} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 bg-linear-to-t from-[#8fb4dc] to-[#dcebfa]" style={{ clipPath: `inset(0 0 0 ${position}%)` }}>
        <img src={cutout} alt="" draggable={false} className="size-full object-cover" />
      </div>
      <span className="absolute left-3 top-3 rounded-control bg-toast text-accent-ink px-2.5 py-1 text-[13px] font-semibold">Before</span>
      <span className="absolute right-3 top-3 rounded-control bg-toast text-accent-ink px-2.5 py-1 text-[13px] font-semibold">After</span>
      {/* The whole picture is the slider, so it can be dragged anywhere and used with a keyboard */}
      <input type="range" min={0} max={100} value={position} aria-label="Compare before and after" aria-valuetext={`${100 - position}% after`} onChange={(e) => setPosition(Number(e.target.value))} className="peer absolute inset-0 size-full opacity-0 cursor-ew-resize touch-pan-y" />
      <span className="absolute inset-y-0 w-0.75 -translate-x-1/2 bg-panel shadow-float pointer-events-none peer-focus-visible:ring-4 ring-accent" style={{ left: `${position}%` }}>
        <span className="absolute top-1/2 left-1/2 -translate-1/2 grid place-items-center size-11 rounded-full bg-panel shadow-float text-ink font-bold" aria-hidden>‹ ›</span>
      </span>
    </figure>
  );
}
