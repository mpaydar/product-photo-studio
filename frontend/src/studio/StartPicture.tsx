import { useState } from "react";
// All pictures are optional, so the app also builds without them. The example shows only when every one has
// been saved from the app (start/SOURCES.md), so it never shows an invented result
const pictures = import.meta.glob<string>("./start/headphones*.webp", { eager: true, query: "?url", import: "default" });
const before = pictures["./start/headphones.webp"];
const cutout = pictures["./start/headphones-cutout.webp"];
const RESULTS = [
  { name: "eBay ready", size: "1600 × 1600", src: pictures["./start/headphones-ebay.webp"] },
  { name: "Facebook ready", size: "1200 × 1200", src: pictures["./start/headphones-facebook.webp"] },
];

const hasStartPicture = Boolean(before && cutout && RESULTS.every((r) => r.src));

/** The first visit's example: one used item before and after, with a divider to drag, and what it's saved as. */
export function StartPicture({ className = "" }: { className?: string }) {
  const [position, setPosition] = useState(50);
  if (!hasStartPicture) return null;
  return (
    <figure aria-label="Used headphones on a desk, before and after the background is removed, and as saved for eBay and Facebook" className={className}>
    <div className="relative aspect-[3/2] rounded-sheet overflow-hidden select-none">
      <img src={before} alt="" width={960} height={640} fetchPriority="high" draggable={false} className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 bg-linear-to-t from-sky to-sky-soft" style={{ clipPath: `inset(0 0 0 ${position}%)` }}>
        <img src={cutout} alt="" width={960} height={640} draggable={false} className="size-full object-cover" />
      </div>
      <span className="absolute left-3 top-3 rounded-control bg-toast text-ink px-2.5 py-1 text-[13px] font-semibold">Your photo</span>
      <span className="absolute right-3 top-3 rounded-control bg-toast text-ink px-2.5 py-1 text-[13px] font-semibold">Background gone</span>
      {/* The whole picture is the slider, so it can be dragged anywhere and used with a keyboard */}
      <input type="range" min={0} max={100} value={position} aria-label="Compare before and after" aria-valuetext={`${100 - position}% after`} onChange={(e) => setPosition(Number(e.target.value))} className="peer absolute inset-0 size-full opacity-0 cursor-ew-resize touch-pan-y" />
      <span className="absolute inset-y-0 w-0.75 -translate-x-1/2 bg-panel shadow-float pointer-events-none peer-focus-visible:ring-4 ring-accent" style={{ left: `${position}%` }}>
        <span className="absolute top-1/2 left-1/2 -translate-1/2 grid place-items-center size-11 rounded-full bg-panel shadow-float text-ink font-bold" aria-hidden>‹ ›</span>
      </span>
    </div>
    <ul className="grid grid-cols-2 gap-2.5 mt-2.5">
      {RESULTS.map((r) => (
        <li key={r.name} className="flex items-center gap-2.5 rounded-2xl bg-raised p-2">
          <img src={r.src} alt="" width={240} height={240} className="size-16 lg:size-26 shrink-0 rounded-xl" />
          <span className="text-sm font-semibold leading-tight">{r.name}<span className="block mt-0.5 text-[13px] font-normal text-muted">{r.size}</span></span>
        </li>
      ))}
    </ul>
    </figure>
  );
}
