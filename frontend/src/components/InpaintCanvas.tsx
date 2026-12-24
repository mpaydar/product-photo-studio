import { useCallback, useEffect, useRef, useState } from "react";
import { capture } from "../lib/pointer";

interface InpaintCanvasProps {
  imageSrc: string;
  brushSize: number;
  maskCanvasRef: React.RefObject<HTMLCanvasElement | null>;
}

export function InpaintCanvas({ imageSrc, brushSize, maskCanvasRef }: InpaintCanvasProps) {
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawing = useRef(false);
  const lastPos = useRef<{ x: number; y: number } | null>(null);
  const history = useRef<ImageData[]>([]);
  const historyIndex = useRef(-1);
  const [imageLoaded, setImageLoaded] = useState(false);
  const imageRef = useRef<HTMLImageElement | null>(null);
  // Work at a capped resolution to keep canvas responsive
  const MAX_DIM = 1200;
  const dims = useRef({ w: 0, h: 0, scale: 1 });

  const renderDisplay = useCallback(() => {
    const display = displayCanvasRef.current;
    const mask = maskCanvasRef.current;
    const img = imageRef.current;
    if (!display || !mask || !img) return;
    const ctx = display.getContext("2d")!;
    const w = display.width;
    const h = display.height;

    // Draw the source image
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    // Read mask pixels and draw red overlay only where mask is white
    const maskCtx = mask.getContext("2d")!;
    const maskData = maskCtx.getImageData(0, 0, mask.width, mask.height);
    const md = maskData.data;

    // Check if any mask pixel is white (skip overlay if mask is empty)
    let hasWhite = false;
    for (let i = 0; i < md.length; i += 4) {
      if (md[i] > 127) { hasWhite = true; break; }
    }
    if (!hasWhite) return;

    // Build a red overlay canvas from the mask
    const overlay = document.createElement("canvas");
    overlay.width = mask.width;
    overlay.height = mask.height;
    const oCtx = overlay.getContext("2d")!;
    const oData = oCtx.createImageData(mask.width, mask.height);
    for (let i = 0; i < md.length; i += 4) {
      if (md[i] > 127) { // white pixel in mask = area to erase
        oData.data[i] = 255;     // R
        oData.data[i + 1] = 50;  // G
        oData.data[i + 2] = 50;  // B
        oData.data[i + 3] = 130; // A
      }
    }
    oCtx.putImageData(oData, 0, 0);

    // Draw the overlay on top of the image
    ctx.drawImage(overlay, 0, 0, w, h);
  }, [maskCanvasRef]);

  // Load image
  useEffect(() => {
    setImageLoaded(false);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      imageRef.current = img;
      const display = displayCanvasRef.current;
      const mask = maskCanvasRef.current;
      if (!display || !mask) return;

      // Cap working resolution
      const ratio = Math.min(MAX_DIM / img.naturalWidth, MAX_DIM / img.naturalHeight, 1);
      const w = Math.round(img.naturalWidth * ratio);
      const h = Math.round(img.naturalHeight * ratio);
      dims.current = { w, h, scale: ratio };

      display.width = w;
      display.height = h;
      mask.width = w;
      mask.height = h;

      const maskCtx = mask.getContext("2d")!;
      maskCtx.fillStyle = "black";
      maskCtx.fillRect(0, 0, w, h);

      history.current = [maskCtx.getImageData(0, 0, w, h)];
      historyIndex.current = 0;

      setImageLoaded(true);
      renderDisplay();
    };
    img.src = imageSrc;
  }, [imageSrc]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (imageLoaded) renderDisplay();
  }, [imageLoaded, renderDisplay]);

  function saveSnapshot() {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d")!;
    history.current = history.current.slice(0, historyIndex.current + 1);
    history.current.push(ctx.getImageData(0, 0, mask.width, mask.height));
    historyIndex.current = history.current.length - 1;
  }

  function undo() {
    if (historyIndex.current <= 0) return;
    historyIndex.current--;
    const mask = maskCanvasRef.current;
    if (!mask) return;
    mask.getContext("2d")!.putImageData(history.current[historyIndex.current], 0, 0);
    renderDisplay();
  }

  function redo() {
    if (historyIndex.current >= history.current.length - 1) return;
    historyIndex.current++;
    const mask = maskCanvasRef.current;
    if (!mask) return;
    mask.getContext("2d")!.putImageData(history.current[historyIndex.current], 0, 0);
    renderDisplay();
  }

  function clearMask() {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d")!;
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, mask.width, mask.height);
    saveSnapshot();
    renderDisplay();
  }

  // Convert pointer event to canvas coordinates
  function toCanvasCoords(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = displayCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function paintStroke(x1: number, y1: number, x2: number, y2: number) {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d")!;
    ctx.strokeStyle = "white";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = brushSize;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    renderDisplay();
  }

  function paintDot(x: number, y: number) {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.beginPath();
    ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    renderDisplay();
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    isDrawing.current = true;
    capture(displayCanvasRef.current, e.pointerId);
    const pos = toCanvasCoords(e);
    lastPos.current = pos;
    paintDot(pos.x, pos.y);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawing.current) return;
    const pos = toCanvasCoords(e);
    if (lastPos.current) {
      paintStroke(lastPos.current.x, lastPos.current.y, pos.x, pos.y);
    }
    lastPos.current = pos;
  }

  function handlePointerUp() {
    if (!isDrawing.current) return;
    isDrawing.current = false;
    lastPos.current = null;
    saveSnapshot();
  }

  // Keyboard shortcuts
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const mod = navigator.platform.toUpperCase().includes("MAC") ? e.metaKey : e.ctrlKey;
      if (mod && e.shiftKey && e.key === "z") { e.preventDefault(); redo(); }
      else if (mod && e.key === "z") { e.preventDefault(); undo(); }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  return (
    <div className="flex flex-col h-full gap-2">
      <div className="flex gap-2 items-center shrink-0">
        <button type="button" onClick={undo} className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-3 py-1.5 rounded-lg">Undo</button>
        <button type="button" onClick={redo} className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-3 py-1.5 rounded-lg">Redo</button>
        <button type="button" onClick={clearMask} className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-3 py-1.5 rounded-lg">Clear</button>
        <span className="text-xs text-zinc-500 ml-auto">Paint red to mark areas to erase</span>
      </div>

      <div className="flex-1 min-h-0 bg-zinc-900 border border-zinc-700 rounded-xl overflow-hidden flex items-center justify-center">
        {!imageLoaded && <div className="text-zinc-500 text-sm">Loading image…</div>}
        <canvas
          ref={displayCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className="object-contain"
          style={{
            cursor: "crosshair",
            maxWidth: "100%",
            maxHeight: "100%",
            display: imageLoaded ? "block" : "none",
            touchAction: "none",
          }}
        />
        <canvas ref={maskCanvasRef} style={{ display: "none" }} />
      </div>
    </div>
  );
}
