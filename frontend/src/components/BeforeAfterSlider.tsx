import { useRef, useState } from "react";
import { capture } from "../lib/pointer";

interface BeforeAfterSliderProps {
  beforeSrc: string;
  afterSrc: string;
}

const CHECKERBOARD = "repeating-conic-gradient(#52525b 0% 25%, #3f3f46 0% 50%) 0 0 / 20px 20px";

export function BeforeAfterSlider({ beforeSrc, afterSrc }: BeforeAfterSliderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(50); // percentage

  function moveTo(clientX: number) {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    setPosition(Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)));
  }

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden rounded-xl select-none cursor-col-resize touch-pan-y"
      onPointerDown={(e) => {
        capture(e.currentTarget, e.pointerId);
        moveTo(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) moveTo(e.clientX);
      }}
    >
      {/* Each side is clipped at the divider, so the original never shows through a transparent cutout */}
      <img
        src={beforeSrc}
        alt="Before"
        className="absolute inset-0 w-full h-full object-contain"
        style={{ clipPath: `inset(0 0 0 ${position}%)` }}
        draggable={false}
      />
      <img
        src={afterSrc}
        alt="After"
        className="absolute inset-0 w-full h-full object-contain"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)`, background: CHECKERBOARD }}
        draggable={false}
      />

      {/* Keyboard and screen reader control for the divider */}
      <input
        type="range"
        aria-label="Compare before and after"
        aria-valuetext={`${Math.round(position)}% after`}
        min={0}
        max={100}
        value={Math.round(position)}
        onChange={(e) => setPosition(Number(e.target.value))}
        className="peer sr-only"
      />

      {/* Divider line and handle */}
      <div
        className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(0,0,0,0.6)] pointer-events-none peer-focus-visible:*:ring-4 peer-focus-visible:*:ring-blue-500"
        style={{ left: `${position}%` }}
      >
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white shadow-lg flex items-center justify-center">
          <svg className="w-5 h-5 text-zinc-600" fill="none" viewBox="0 0 24 24" aria-hidden="true">
            <path
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M8 9l-3 3 3 3M16 9l3 3-3 3"
            />
          </svg>
        </div>
      </div>

      {/* Labels */}
      <span className="absolute top-3 left-3 text-xs font-semibold text-white bg-black/50 px-2 py-1 rounded pointer-events-none">
        After
      </span>
      <span className="absolute top-3 right-3 text-xs font-semibold text-white bg-black/50 px-2 py-1 rounded pointer-events-none">
        Before
      </span>
    </div>
  );
}
