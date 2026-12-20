import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "../stores/appStore";
import { composeImages, uploadFiles, getImageUrl } from "../lib/api";

interface Layer {
  id: string;
  imageId: string;
  version?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  filename: string;
  zDepth: number; // 3D z-axis depth: 0 = neutral, positive = toward user, negative = away
}

type CanvasPreset = { label: string; w: number; h: number };

const CANVAS_PRESETS: CanvasPreset[] = [
  { label: "1600×1600", w: 1600, h: 1600 },
  { label: "1200×1200", w: 1200, h: 1200 },
  { label: "1080×1080", w: 1080, h: 1080 },
];

function generateId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function ComposePage() {
  const { images, addImages, processing, setProcessing, setStep, updateImageVersions } =
    useAppStore();

  const [layers, setLayers] = useState<Layer[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 1600, h: 1600 });
  const [showAddDropdown, setShowAddDropdown] = useState(false);
  const [composedUrl, setComposedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Drag/resize refs
  const dragging = useRef<{
    layerId: string;
    startMouseX: number;
    startMouseY: number;
    layerX: number;
    layerY: number;
  } | null>(null);

  const resizing = useRef<{
    layerId: string;
    startMouseX: number;
    startMouseY: number;
    startW: number;
    startH: number;
    startX: number;
    startY: number;
    corner: string;
    aspectRatio: number;
  } | null>(null);

  const [displayScale, setDisplayScale] = useState(0.5);

  useEffect(() => {
    function computeScale() {
      if (!canvasContainerRef.current) return;
      const containerW = canvasContainerRef.current.clientWidth - 32;
      const containerH = canvasContainerRef.current.clientHeight - 80;
      const scaleW = containerW / canvasSize.w;
      const scaleH = containerH / canvasSize.h;
      setDisplayScale(Math.min(scaleW, scaleH, 1));
    }
    computeScale();
    window.addEventListener("resize", computeScale);
    return () => window.removeEventListener("resize", computeScale);
  }, [canvasSize]);

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null;

  // Images with bg removed
  const bgRemovedImages = images.filter((img) => (img.versions ?? []).includes("nobg"));

  // ---- Add existing bg-removed image ----
  function addExistingImage(imageId: string) {
    const img = images.find((i) => i.image_id === imageId);
    if (!img) return;
    const size = Math.round(canvasSize.w * 0.5);
    const offset = layers.length * 60;
    setLayers((prev) => [
      ...prev,
      {
        id: generateId(),
        imageId,
        version: "nobg",
        x: Math.round((canvasSize.w - size) / 2) + offset,
        y: Math.round((canvasSize.h - size) / 2) + offset,
        width: size,
        height: size,
        filename: img.filename,
        zDepth: 0,
      },
    ]);
    setShowAddDropdown(false);
  }

  // ---- Upload new image from computer and add as layer ----
  async function handleFileUpload(files: FileList | File[]) {
    setError(null);
    setProcessing(true);
    try {
      const uploaded = await uploadFiles(Array.from(files));
      addImages(uploaded);
      // Add each uploaded image as a layer (using original — no bg removal needed for overlays like screenshots)
      for (const img of uploaded) {
        const size = Math.round(canvasSize.w * 0.4);
        const offset = layers.length * 60;
        setLayers((prev) => [
          ...prev,
          {
            id: generateId(),
            imageId: img.image_id,
            version: undefined, // use original (screenshots, specs, etc don't need bg removal)
            x: Math.round((canvasSize.w - size) / 2) + offset,
            y: Math.round((canvasSize.h - size) / 2) + offset,
            width: size,
            height: size,
            filename: img.filename,
          },
        ]);
      }
    } catch {
      setError("Upload failed.");
    } finally {
      setProcessing(false);
      setShowAddDropdown(false);
    }
  }

  // ---- Layer z-order ----
  function moveLayerUp(layerId: string) {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === layerId);
      if (idx >= prev.length - 1) return prev;
      const next = [...prev];
      [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
      return next;
    });
  }

  function moveLayerDown(layerId: string) {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === layerId);
      if (idx <= 0) return prev;
      const next = [...prev];
      [next[idx], next[idx - 1]] = [next[idx - 1], next[idx]];
      return next;
    });
  }

  function deleteLayer(layerId: string) {
    setLayers((prev) => prev.filter((l) => l.id !== layerId));
    if (selectedLayerId === layerId) setSelectedLayerId(null);
  }

  // ---- Drag handler ----
  const handleLayerMouseDown = useCallback(
    (e: React.MouseEvent, layerId: string) => {
      e.preventDefault();
      e.stopPropagation();
      setSelectedLayerId(layerId);
      const layer = layers.find((l) => l.id === layerId);
      if (!layer) return;
      dragging.current = {
        layerId,
        startMouseX: e.clientX,
        startMouseY: e.clientY,
        layerX: layer.x,
        layerY: layer.y,
      };
    },
    [layers],
  );

  // ---- Resize handler ----
  const handleResizeMouseDown = useCallback(
    (e: React.MouseEvent, layerId: string, corner: string) => {
      e.preventDefault();
      e.stopPropagation();
      const layer = layers.find((l) => l.id === layerId);
      if (!layer) return;
      resizing.current = {
        layerId,
        startMouseX: e.clientX,
        startMouseY: e.clientY,
        startW: layer.width,
        startH: layer.height,
        startX: layer.x,
        startY: layer.y,
        corner,
        aspectRatio: layer.width / layer.height || 1,
      };
    },
    [layers],
  );

  // ---- Global mouse move/up for drag & resize ----
  useEffect(() => {
    function handleMouseMove(e: MouseEvent) {
      if (dragging.current) {
        const { layerId, startMouseX, startMouseY, layerX, layerY } = dragging.current;
        const dx = (e.clientX - startMouseX) / displayScale;
        const dy = (e.clientY - startMouseY) / displayScale;
        setLayers((prev) =>
          prev.map((l) =>
            l.id === layerId ? { ...l, x: Math.round(layerX + dx), y: Math.round(layerY + dy) } : l,
          ),
        );
      } else if (resizing.current) {
        const r = resizing.current;
        const dx = (e.clientX - r.startMouseX) / displayScale;
        const dy = (e.clientY - r.startMouseY) / displayScale;

        let newW = r.startW;
        let newH = r.startH;
        let newX = r.startX;
        let newY = r.startY;

        if (r.corner === "br") {
          newW = Math.max(40, r.startW + dx);
          newH = Math.round(newW / r.aspectRatio);
        } else if (r.corner === "bl") {
          newW = Math.max(40, r.startW - dx);
          newH = Math.round(newW / r.aspectRatio);
          newX = r.startX + r.startW - newW;
        } else if (r.corner === "tr") {
          newW = Math.max(40, r.startW + dx);
          newH = Math.round(newW / r.aspectRatio);
          newY = r.startY + r.startH - newH;
        } else if (r.corner === "tl") {
          newW = Math.max(40, r.startW - dx);
          newH = Math.round(newW / r.aspectRatio);
          newX = r.startX + r.startW - newW;
          newY = r.startY + r.startH - newH;
        }

        setLayers((prev) =>
          prev.map((l) =>
            l.id === r.layerId
              ? { ...l, x: Math.round(newX), y: Math.round(newY), width: Math.round(newW), height: Math.round(newH) }
              : l,
          ),
        );
      }
    }

    function handleMouseUp() {
      dragging.current = null;
      resizing.current = null;
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [displayScale]);

  // ---- 3D Zoom on scroll/pinch (selected layer) ----
  const canvasElRef = useRef<HTMLDivElement>(null);
  const selectedLayerIdRef = useRef(selectedLayerId);
  selectedLayerIdRef.current = selectedLayerId;

  useEffect(() => {
    const el = canvasElRef.current;
    if (!el) return;

    function onWheel(e: WheelEvent) {
      const selId = selectedLayerIdRef.current;
      if (!selId) return;
      e.preventDefault();
      e.stopPropagation();
      // Trackpad pinch sends ctrlKey + deltaY; regular scroll sends deltaY
      const delta = e.deltaY > 0 ? -15 : 15;
      setLayers((prev) =>
        prev.map((l) =>
          l.id === selId
            ? { ...l, zDepth: Math.max(-200, Math.min(300, l.zDepth + delta)) }
            : l,
        ),
      );
    }

    // Must use { passive: false } to allow preventDefault on wheel/trackpad
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // ---- Compose ----
  async function handleCompose() {
    if (layers.length === 0) return;
    setError(null);
    setProcessing(true);
    try {
      // Apply zDepth as a scale factor: positive depth = larger (closer), negative = smaller (farther)
      const apiLayers = layers.map((l) => {
        const depthScale = 1 + l.zDepth / 500; // subtle: +100 depth = 1.2x, -100 = 0.8x
        const scaledW = Math.round(l.width * depthScale);
        const scaledH = Math.round(l.height * depthScale);
        // Center the scaled layer around its original center
        const cx = l.x + l.width / 2;
        const cy = l.y + l.height / 2;
        return {
          image_id: l.imageId,
          version: l.version,
          x: Math.round(cx - scaledW / 2),
          y: Math.round(cy - scaledH / 2),
          width: scaledW,
          height: scaledH,
        };
      });
      const result = await composeImages(apiLayers, canvasSize.w, canvasSize.h, [255, 255, 255]);
      if (result.image_id) {
        updateImageVersions(result.image_id, result.versions ?? []);
        setComposedUrl(getImageUrl(result.image_id, "composed") + `&_t=${Date.now()}`);
      }
    } catch {
      setError("Compose failed.");
    } finally {
      setProcessing(false);
    }
  }

  function updateSelectedLayer(field: "x" | "y" | "width" | "height" | "zDepth", value: number) {
    if (!selectedLayerId) return;
    setLayers((prev) => prev.map((l) => (l.id === selectedLayerId ? { ...l, [field]: Math.round(value) } : l)));
  }

  const scaledW = Math.round(canvasSize.w * displayScale);
  const scaledH = Math.round(canvasSize.h * displayScale);

  return (
    <div className="flex gap-6 h-full min-h-0 px-4 py-6">
      {/* Hidden file input for uploading new images */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) handleFileUpload(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Left: canvas area */}
      <div ref={canvasContainerRef} className="flex-1 min-w-0 flex flex-col gap-3">
        <div className="flex items-center gap-3 shrink-0 flex-wrap">
          <h1 className="text-xl font-semibold text-zinc-100">Compose</h1>
          <span className="text-xs text-zinc-500">(optional — skip if not needed)</span>
          <div className="flex gap-1.5 ml-auto">
            {CANVAS_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setCanvasSize({ w: p.w, h: p.h })}
                className={`text-xs px-2.5 py-1 rounded-lg font-medium transition-colors ${
                  canvasSize.w === p.w && canvasSize.h === p.h
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Canvas */}
        <div className="flex-1 min-h-0 flex items-center justify-center bg-zinc-800/50 rounded-xl border border-zinc-700 p-4">
          <div
            style={{ width: scaledW, height: scaledH }}
            ref={canvasElRef}
            className="relative border border-zinc-300 rounded-lg shadow-lg select-none bg-white"
            style={{ perspective: "1200px", overflow: "visible" }}
            onClick={() => setSelectedLayerId(null)}
          >
            {/* Layers */}
            {layers.map((layer) => {
              const isSelected = layer.id === selectedLayerId;
              const src = getImageUrl(layer.imageId, layer.version);
              return (
                <div
                  key={layer.id}
                  style={{
                    position: "absolute",
                    left: Math.round(layer.x * displayScale),
                    top: Math.round(layer.y * displayScale),
                    width: Math.round(layer.width * displayScale),
                    height: Math.round(layer.height * displayScale),
                    cursor: "move",
                    border: isSelected ? "2px solid #3b82f6" : "1px dashed transparent",
                    zIndex: isSelected ? 10 : 1 + Math.round(layer.zDepth),
                    transform: `translateZ(${layer.zDepth}px)`,
                    transformStyle: "preserve-3d",
                    transition: "transform 0.15s ease-out, box-shadow 0.15s ease-out",
                    boxShadow: layer.zDepth > 0
                      ? `0 ${4 + layer.zDepth * 0.1}px ${8 + layer.zDepth * 0.3}px rgba(0,0,0,${0.1 + layer.zDepth * 0.001})`
                      : "none",
                  }}
                  onMouseDown={(e) => handleLayerMouseDown(e, layer.id)}
                >
                  <img
                    src={src}
                    alt={layer.filename}
                    style={{ width: "100%", height: "100%", objectFit: "contain", display: "block", pointerEvents: "none" }}
                    draggable={false}
                  />

                  {/* Resize handles */}
                  {isSelected &&
                    (["tl", "tr", "bl", "br"] as const).map((corner) => (
                      <div
                        key={corner}
                        onMouseDown={(e) => handleResizeMouseDown(e, layer.id, corner)}
                        style={{
                          position: "absolute",
                          width: 12,
                          height: 12,
                          background: "white",
                          border: "2px solid #3b82f6",
                          borderRadius: 2,
                          zIndex: 20,
                          cursor: corner === "tl" || corner === "br" ? "nwse-resize" : "nesw-resize",
                          ...(corner === "tl" && { top: -6, left: -6 }),
                          ...(corner === "tr" && { top: -6, right: -6 }),
                          ...(corner === "bl" && { bottom: -6, left: -6 }),
                          ...(corner === "br" && { bottom: -6, right: -6 }),
                        }}
                      />
                    ))}
                </div>
              );
            })}

            {/* Empty state */}
            {layers.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center text-zinc-400 text-sm">
                Add images to start composing
              </div>
            )}
          </div>
        </div>

        {/* Compose result */}
        {composedUrl && (
          <div className="shrink-0 flex items-center gap-3 bg-zinc-900 border border-zinc-700 rounded-xl p-3">
            <img src={composedUrl} alt="Composed" className="h-16 object-contain rounded" />
            <span className="text-xs text-green-400">Composed successfully!</span>
          </div>
        )}
      </div>

      {/* Right: layer panel */}
      <div className="w-72 shrink-0 flex flex-col gap-4">
        {/* Add image section */}
        <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-4 flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-zinc-200">Layers</h2>

          <div className="flex gap-2">
            {/* Upload from computer */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 text-xs bg-blue-600 hover:bg-blue-500 text-white px-3 py-2 rounded-lg font-medium"
            >
              Upload New
            </button>
            {/* Pick from existing */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAddDropdown((v) => !v)}
                disabled={bgRemovedImages.length === 0}
                className="text-xs bg-zinc-700 hover:bg-zinc-600 disabled:opacity-40 text-zinc-200 px-3 py-2 rounded-lg font-medium"
              >
                From Library
              </button>
              {showAddDropdown && bgRemovedImages.length > 0 && (
                <div className="absolute right-0 top-full mt-1 z-30 bg-zinc-800 border border-zinc-600 rounded-xl shadow-xl overflow-hidden min-w-48 max-h-56 overflow-y-auto">
                  {bgRemovedImages.map((img) => (
                    <button
                      key={img.image_id}
                      type="button"
                      onClick={() => addExistingImage(img.image_id)}
                      className="w-full flex items-center gap-2 px-3 py-2 hover:bg-zinc-700 text-left"
                    >
                      <img
                        src={getImageUrl(img.image_id, "nobg")}
                        alt={img.filename}
                        className="w-8 h-8 object-contain rounded bg-white"
                      />
                      <span className="text-xs text-zinc-200 truncate">{img.filename}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Layer list */}
          {layers.length === 0 ? (
            <p className="text-xs text-zinc-500 text-center py-4">
              No layers yet. Upload images or pick from your library.
            </p>
          ) : (
            <div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
              {[...layers].reverse().map((layer) => {
                const isSelected = layer.id === selectedLayerId;
                const originalIdx = layers.findIndex((l) => l.id === layer.id);
                return (
                  <div
                    key={layer.id}
                    onClick={() => setSelectedLayerId(layer.id)}
                    className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${
                      isSelected ? "bg-blue-900/40 border border-blue-500/50" : "hover:bg-zinc-800 border border-transparent"
                    }`}
                  >
                    <img
                      src={getImageUrl(layer.imageId, layer.version)}
                      alt={layer.filename}
                      className="w-8 h-8 object-contain rounded bg-white shrink-0"
                    />
                    <span className="text-xs text-zinc-200 truncate flex-1">{layer.filename}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button type="button" onClick={(e) => { e.stopPropagation(); moveLayerUp(layer.id); }}
                        disabled={originalIdx === layers.length - 1} title="Forward"
                        className="p-0.5 rounded hover:bg-zinc-700 text-zinc-400 disabled:opacity-30">
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                        </svg>
                      </button>
                      <button type="button" onClick={(e) => { e.stopPropagation(); moveLayerDown(layer.id); }}
                        disabled={originalIdx === 0} title="Backward"
                        className="p-0.5 rounded hover:bg-zinc-700 text-zinc-400 disabled:opacity-30">
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>
                      <button type="button" onClick={(e) => { e.stopPropagation(); deleteLayer(layer.id); }}
                        title="Remove" className="p-0.5 rounded hover:bg-red-900/40 text-zinc-500 hover:text-red-400">
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected layer position/size */}
        {selectedLayer && (
          <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-4 flex flex-col gap-3 shrink-0">
            <h2 className="text-sm font-semibold text-zinc-200">Position & Size</h2>
            <div className="grid grid-cols-2 gap-2">
              {([
                { label: "X", field: "x" as const },
                { label: "Y", field: "y" as const },
                { label: "W", field: "width" as const },
                { label: "H", field: "height" as const },
                { label: "Depth", field: "zDepth" as const },
              ]).map(({ label, field }) => (
                <div key={field}>
                  <label className="block text-xs text-zinc-500 mb-0.5">{label}</label>
                  <input
                    type="number"
                    value={selectedLayer[field]}
                    onChange={(e) => updateSelectedLayer(field, Number(e.target.value))}
                    className="w-full bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs rounded px-2 py-1.5"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Error */}
        {error && (
          <p className="text-xs text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">{error}</p>
        )}

        {/* Compose button */}
        <button
          type="button"
          onClick={handleCompose}
          disabled={processing || layers.length === 0}
          className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium px-4 py-2.5 rounded-lg flex items-center justify-center gap-2"
        >
          {processing ? "Composing..." : "Compose"}
        </button>

        {/* Navigation */}
        <div className="flex gap-2 mt-auto shrink-0">
          <button type="button" onClick={() => setStep(2)}
            className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium px-4 py-2.5 rounded-lg flex items-center justify-center gap-1">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
          <button type="button" onClick={() => setStep(3)}
            className="flex-1 bg-zinc-700 hover:bg-zinc-600 text-zinc-200 text-sm font-medium px-4 py-2.5 rounded-lg">
            Skip
          </button>
          <button type="button" onClick={() => setStep(4)}
            className="flex-1 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium px-4 py-2.5 rounded-lg flex items-center justify-center gap-1">
            Next
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
