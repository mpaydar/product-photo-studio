import { useCallback, useEffect, useRef, useState } from "react";

interface InpaintCanvasProps {
  imageSrc: string;
  brushSize: number;
  maskCanvasRef: React.RefObject<HTMLCanvasElement>;
  onExportMask?: () => void;
}

export function InpaintCanvas({ imageSrc, brushSize, maskCanvasRef }: InpaintCanvasProps) {
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const isDrawing = useRef(false);
  const lastPos = useRef<{ x: number; y: number } | null>(null);

  // History for undo/redo
  const history = useRef<ImageData[]>([]);
  const historyIndex = useRef<number>(-1);

  const [imageLoaded, setImageLoaded] = useState(false);
  const imageRef = useRef<HTMLImageElement | null>(null);

  // Convert display canvas coordinates to mask canvas coordinates
  function toMaskCoords(
    clientX: number,
    clientY: number,
    displayCanvas: HTMLCanvasElement,
    maskCanvas: HTMLCanvasElement,
  ) {
    const rect = displayCanvas.getBoundingClientRect();
    const scaleX = maskCanvas.width / rect.width;
    const scaleY = maskCanvas.height / rect.height;
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  }

  // Draw the display canvas: image + red overlay from mask
  const renderDisplay = useCallback(() => {
    const display = displayCanvasRef.current;
    const mask = maskCanvasRef.current;
    if (!display || !mask || !imageRef.current) return;

    const ctx = display.getContext("2d");
    if (!ctx) return;

    // Draw the source image
    ctx.clearRect(0, 0, display.width, display.height);
    ctx.drawImage(imageRef.current, 0, 0, display.width, display.height);

    // Draw red overlay where mask is white
    const maskCtx = mask.getContext("2d");
    if (!maskCtx) return;
    const maskData = maskCtx.getImageData(0, 0, mask.width, mask.height);

    // Create an overlay canvas matching display size
    const offscreen = document.createElement("canvas");
    offscreen.width = display.width;
    offscreen.height = display.height;
    const offCtx = offscreen.getContext("2d");
    if (!offCtx) return;

    // Scale mask pixels to display size for the overlay
    offCtx.drawImage(mask, 0, 0, offscreen.width, offscreen.height);
    const displayMaskData = offCtx.getImageData(0, 0, offscreen.width, offscreen.height);

    // Build red overlay ImageData
    const overlayData = ctx.createImageData(display.width, display.height);
    for (let i = 0; i < displayMaskData.data.length; i += 4) {
      const brightness = displayMaskData.data[i]; // mask is grayscale
      if (brightness > 127) {
        overlayData.data[i] = 220;     // R
        overlayData.data[i + 1] = 50;  // G
        overlayData.data[i + 2] = 50;  // B
        overlayData.data[i + 3] = 140; // A — semi-transparent
      }
    }
    ctx.putImageData(overlayData, 0, 0);

    // Re-draw image underneath by compositing
    // Actually we need: image first, then overlay on top
    // Let's redo: draw image, then put overlay using drawImage trick
    ctx.clearRect(0, 0, display.width, display.height);
    ctx.drawImage(imageRef.current, 0, 0, display.width, display.height);

    // Put overlay on top
    const overlayCanvas = document.createElement("canvas");
    overlayCanvas.width = display.width;
    overlayCanvas.height = display.height;
    const overlayCtx = overlayCanvas.getContext("2d");
    if (overlayCtx) {
      overlayCtx.putImageData(overlayData, 0, 0);
      ctx.drawImage(overlayCanvas, 0, 0);
    }
  }, [maskCanvasRef]);

  // Load image and initialize canvases
  useEffect(() => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      imageRef.current = img;

      const display = displayCanvasRef.current;
      const mask = maskCanvasRef.current;
      if (!display || !mask) return;

      // Set mask canvas to natural image size
      mask.width = img.naturalWidth;
      mask.height = img.naturalHeight;

      // Fill mask with black (no mask)
      const maskCtx = mask.getContext("2d");
      if (maskCtx) {
        maskCtx.fillStyle = "black";
        maskCtx.fillRect(0, 0, mask.width, mask.height);
      }

      // Set display canvas to match natural size (CSS will scale it)
      display.width = img.naturalWidth;
      display.height = img.naturalHeight;

      // Save initial blank state to history
      history.current = [];
      historyIndex.current = -1;
      saveSnapshot();

      setImageLoaded(true);
      renderDisplay();
    };
    img.src = imageSrc;
  }, [imageSrc]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-render display whenever image is loaded
  useEffect(() => {
    if (imageLoaded) renderDisplay();
  }, [imageLoaded, renderDisplay]);

  function saveSnapshot() {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, mask.width, mask.height);
    // Truncate any redo history
    history.current = history.current.slice(0, historyIndex.current + 1);
    history.current.push(snap);
    historyIndex.current = history.current.length - 1;
  }

  function undo() {
    if (historyIndex.current <= 0) return;
    historyIndex.current -= 1;
    restoreSnapshot(historyIndex.current);
  }

  function redo() {
    if (historyIndex.current >= history.current.length - 1) return;
    historyIndex.current += 1;
    restoreSnapshot(historyIndex.current);
  }

  function restoreSnapshot(index: number) {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(history.current[index], 0, 0);
    renderDisplay();
  }

  function clearMask() {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, mask.width, mask.height);
    saveSnapshot();
    renderDisplay();
  }

  function paintAt(x: number, y: number) {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "white";
    ctx.beginPath();
    ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    renderDisplay();
  }

  function paintLine(x1: number, y1: number, x2: number, y2: number) {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d");
    if (!ctx) return;

    ctx.strokeStyle = "white";
    ctx.lineWidth = brushSize;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    renderDisplay();
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const display = displayCanvasRef.current;
    const mask = maskCanvasRef.current;
    if (!display || !mask) return;

    isDrawing.current = true;
    display.setPointerCapture(e.pointerId);

    const pos = toMaskCoords(e.clientX, e.clientY, display, mask);
    lastPos.current = pos;
    paintAt(pos.x, pos.y);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!isDrawing.current) return;
    const display = displayCanvasRef.current;
    const mask = maskCanvasRef.current;
    if (!display || !mask) return;

    const pos = toMaskCoords(e.clientX, e.clientY, display, mask);
    if (lastPos.current) {
      paintLine(lastPos.current.x, lastPos.current.y, pos.x, pos.y);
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
      const isMac = navigator.platform.toUpperCase().includes("MAC");
      const ctrlOrCmd = isMac ? e.metaKey : e.ctrlKey;

      if (ctrlOrCmd && e.shiftKey && e.key === "z") {
        e.preventDefault();
        redo();
      } else if (ctrlOrCmd && e.key === "z") {
        e.preventDefault();
        undo();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }); // re-attach each render so closure has latest history refs

  return (
    <div ref={containerRef} className="flex flex-col h-full gap-2">
      {/* Toolbar */}
      <div className="flex gap-2 items-center shrink-0">
        <button
          type="button"
          onClick={undo}
          title="Undo (Cmd+Z)"
          className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-3 py-1.5 rounded-lg transition-colors"
        >
          Undo
        </button>
        <button
          type="button"
          onClick={redo}
          title="Redo (Cmd+Shift+Z)"
          className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-3 py-1.5 rounded-lg transition-colors"
        >
          Redo
        </button>
        <button
          type="button"
          onClick={clearMask}
          className="bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs px-3 py-1.5 rounded-lg transition-colors"
        >
          Clear
        </button>
      </div>

      {/* Canvas area */}
      <div className="flex-1 min-h-0 bg-zinc-900 border border-zinc-700 rounded-xl overflow-hidden relative flex items-center justify-center">
        {!imageLoaded && (
          <div className="text-zinc-500 text-sm">Loading image…</div>
        )}
        <canvas
          ref={displayCanvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          style={{
            cursor: "crosshair",
            maxWidth: "100%",
            maxHeight: "100%",
            display: imageLoaded ? "block" : "none",
            touchAction: "none",
          }}
        />
        {/* Hidden mask canvas — not rendered in DOM visually */}
        <canvas ref={maskCanvasRef} style={{ display: "none" }} />
      </div>
    </div>
  );
}
