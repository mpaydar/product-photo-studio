import { useCallback, useEffect, useRef, useState } from "react";

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface CropOverlayProps {
  imageSrc: string;
  onCrop: (x: number, y: number, w: number, h: number) => void;
}

type AspectRatio = "free" | "1:1" | "4:3" | "3:4" | "16:9";

const ASPECT_RATIOS: { label: string; value: AspectRatio; ratio: number | null }[] = [
  { label: "Free", value: "free", ratio: null },
  { label: "1:1", value: "1:1", ratio: 1 },
  { label: "4:3", value: "4:3", ratio: 4 / 3 },
  { label: "3:4", value: "3:4", ratio: 3 / 4 },
  { label: "16:9", value: "16:9", ratio: 16 / 9 },
];

export function CropOverlay({ imageSrc, onCrop }: CropOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("free");
  // crop rect as fraction of displayed image (0..1)
  const [crop, setCrop] = useState<CropRect>({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  const [imageLoaded, setImageLoaded] = useState(false);

  // Dragging state
  const dragState = useRef<{
    type: "move" | "none";
    startMouseX: number;
    startMouseY: number;
    startCrop: CropRect;
  } | null>(null);

  // Get displayed image bounds relative to container
  function getImageBounds() {
    const img = imgRef.current;
    const container = containerRef.current;
    if (!img || !container) return null;
    const cr = container.getBoundingClientRect();
    const ir = img.getBoundingClientRect();
    return {
      left: ir.left - cr.left,
      top: ir.top - cr.top,
      width: ir.width,
      height: ir.height,
    };
  }

  const constrainCrop = useCallback(
    (c: CropRect, ratio: AspectRatio): CropRect => {
      const ar = ASPECT_RATIOS.find((a) => a.value === ratio)?.ratio ?? null;
      let { x, y, w, h } = c;
      if (ar !== null) {
        h = w / ar;
      }
      // Clamp
      x = Math.max(0, Math.min(1 - w, x));
      y = Math.max(0, Math.min(1 - h, y));
      w = Math.min(w, 1 - x);
      h = Math.min(h, 1 - y);
      return { x, y, w, h };
    },
    []
  );

  // When aspect ratio changes, adjust crop height
  useEffect(() => {
    setCrop((prev) => constrainCrop(prev, aspectRatio));
  }, [aspectRatio, constrainCrop]);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const bounds = getImageBounds();
      if (!bounds) return;
      dragState.current = {
        type: "move",
        startMouseX: e.clientX,
        startMouseY: e.clientY,
        startCrop: { ...crop },
      };
    },
    [crop]
  );

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!dragState.current || dragState.current.type === "none") return;
      const bounds = getImageBounds();
      if (!bounds) return;
      const dx = (e.clientX - dragState.current.startMouseX) / bounds.width;
      const dy = (e.clientY - dragState.current.startMouseY) / bounds.height;
      const { startCrop } = dragState.current;
      const newX = Math.max(0, Math.min(1 - startCrop.w, startCrop.x + dx));
      const newY = Math.max(0, Math.min(1 - startCrop.h, startCrop.y + dy));
      setCrop({ ...startCrop, x: newX, y: newY });
    };

    const onMouseUp = () => {
      dragState.current = null;
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  function handleApplyCrop() {
    const img = imgRef.current;
    if (!img) return;
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const x = Math.round(crop.x * natW);
    const y = Math.round(crop.y * natH);
    const w = Math.round(crop.w * natW);
    const h = Math.round(crop.h * natH);
    onCrop(x, y, w, h);
  }

  const bounds = imageLoaded ? getImageBounds() : null;

  const cropStyle = bounds
    ? {
        left: `${bounds.left + crop.x * bounds.width}px`,
        top: `${bounds.top + crop.y * bounds.height}px`,
        width: `${crop.w * bounds.width}px`,
        height: `${crop.h * bounds.height}px`,
      }
    : {};

  return (
    <div className="flex flex-col h-full gap-3">
      {/* Aspect ratio presets */}
      <div className="flex gap-2 shrink-0">
        {ASPECT_RATIOS.map((ar) => (
          <button
            key={ar.value}
            type="button"
            onClick={() => setAspectRatio(ar.value)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              aspectRatio === ar.value
                ? "bg-blue-600 text-white"
                : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
            }`}
          >
            {ar.label}
          </button>
        ))}
      </div>

      {/* Image + crop overlay */}
      <div
        ref={containerRef}
        className="flex-1 relative bg-zinc-950 rounded-xl overflow-hidden flex items-center justify-center min-h-0"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={imageSrc}
          alt="Crop preview"
          className="max-w-full max-h-full object-contain"
          draggable={false}
          onLoad={() => setImageLoaded(true)}
        />

        {imageLoaded && bounds && (
          <>
            {/* Dark overlay — four quadrants */}
            {/* Top */}
            <div
              className="absolute bg-black/60 pointer-events-none"
              style={{
                left: `${bounds.left}px`,
                top: `${bounds.top}px`,
                width: `${bounds.width}px`,
                height: `${crop.y * bounds.height}px`,
              }}
            />
            {/* Bottom */}
            <div
              className="absolute bg-black/60 pointer-events-none"
              style={{
                left: `${bounds.left}px`,
                top: `${bounds.top + (crop.y + crop.h) * bounds.height}px`,
                width: `${bounds.width}px`,
                height: `${(1 - crop.y - crop.h) * bounds.height}px`,
              }}
            />
            {/* Left */}
            <div
              className="absolute bg-black/60 pointer-events-none"
              style={{
                left: `${bounds.left}px`,
                top: `${bounds.top + crop.y * bounds.height}px`,
                width: `${crop.x * bounds.width}px`,
                height: `${crop.h * bounds.height}px`,
              }}
            />
            {/* Right */}
            <div
              className="absolute bg-black/60 pointer-events-none"
              style={{
                left: `${bounds.left + (crop.x + crop.w) * bounds.width}px`,
                top: `${bounds.top + crop.y * bounds.height}px`,
                width: `${(1 - crop.x - crop.w) * bounds.width}px`,
                height: `${crop.h * bounds.height}px`,
              }}
            />

            {/* Crop rectangle */}
            <div
              className="absolute border-2 border-white cursor-move"
              style={cropStyle}
              onMouseDown={onMouseDown}
            >
              {/* Rule-of-thirds lines */}
              <div className="absolute inset-0 pointer-events-none">
                <div className="absolute top-1/3 left-0 right-0 border-t border-white/30" />
                <div className="absolute top-2/3 left-0 right-0 border-t border-white/30" />
                <div className="absolute left-1/3 top-0 bottom-0 border-l border-white/30" />
                <div className="absolute left-2/3 top-0 bottom-0 border-l border-white/30" />
              </div>
              {/* Corner handles */}
              {(["tl", "tr", "bl", "br"] as const).map((pos) => (
                <div
                  key={pos}
                  className={`absolute w-3 h-3 bg-white rounded-sm ${
                    pos === "tl" ? "-top-1.5 -left-1.5" :
                    pos === "tr" ? "-top-1.5 -right-1.5" :
                    pos === "bl" ? "-bottom-1.5 -left-1.5" :
                    "-bottom-1.5 -right-1.5"
                  }`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {/* Apply crop button */}
      <button
        type="button"
        onClick={handleApplyCrop}
        disabled={!imageLoaded}
        className="shrink-0 w-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium px-4 py-2.5 rounded-lg transition-colors"
      >
        Apply Crop
      </button>
    </div>
  );
}
