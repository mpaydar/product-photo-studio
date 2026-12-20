import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "../stores/appStore";
import { composeImages, getImageUrl } from "../lib/api";

interface Layer {
  id: string;
  imageId: string;
  version?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  filename: string;
}

type CanvasPreset = { label: string; w: number; h: number };

const CANVAS_PRESETS: CanvasPreset[] = [
  { label: "1600×1600", w: 1600, h: 1600 },
  { label: "1200×1200", w: 1200, h: 1200 },
  { label: "1080×1080", w: 1080, h: 1080 },
];

/** Returns the latest version string for an image (last in the versions array), or undefined */
function getLatestVersion(versions: string[]): string | undefined {
  return versions.length > 0 ? versions[versions.length - 1] : undefined;
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function ComposePage() {
  const { images, processing, setProcessing, setStep, updateImageVersions } = useAppStore();

  const [layers, setLayers] = useState<Layer[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 1600, h: 1600 });
  const [customW, setCustomW] = useState("1600");
  const [customH, setCustomH] = useState("1600");
  const [showCustom, setShowCustom] = useState(false);
  const [showAddDropdown, setShowAddDropdown] = useState(false);
  const [composedUrl, setComposedUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  // Dragging state stored in refs to avoid re-renders
  const dragging = useRef<{
    layerId: string;
    startMouseX: number;
    startMouseY: number;
    layerX: number;
    layerY: number;
  } | null>(null);

  // Resizing state
  const resizing = useRef<{
    layerId: string;
    startMouseX: number;
    startMouseY: number;
    startW: number;
    startH: number;
    startX: number;
    startY: number;
    corner: "tl" | "tr" | "bl" | "br";
    aspectRatio: number;
  } | null>(null);

  // Compute display scale: fit canvas into the container
  const [displayScale, setDisplayScale] = useState(0.5);

  useEffect(() => {
    function computeScale() {
      if (!canvasContainerRef.current) return;
      const containerW = canvasContainerRef.current.clientWidth - 32; // padding
      const containerH = canvasContainerRef.current.clientHeight - 80; // header room
      const scaleW = containerW / canvasSize.w;
      const scaleH = containerH / canvasSize.h;
      setDisplayScale(Math.min(scaleW, scaleH, 1));
    }
    computeScale();
    window.addEventListener("resize", computeScale);
    return () => window.removeEventListener("resize", computeScale);
  }, [canvasSize]);

  // Recompute scale when canvas size changes
  useEffect(() => {
    if (!canvasContainerRef.current) return;
    const containerW = canvasContainerRef.current.clientWidth - 32;
    const containerH = canvasContainerRef.current.clientHeight - 80;
    const scaleW = containerW / canvasSize.w;
    const scaleH = containerH / canvasSize.h;
    setDisplayScale(Math.min(scaleW, scaleH, 1));
  }, [canvasSize]);

  const selectedLayer = layers.find((l) => l.id === selectedLayerId) ?? null;

  // Only images that have been bg-removed can be added to compose
  const bgRemovedImages = images.filter(
    (img) => (img.versions ?? []).includes("nobg")
  );

  // ---- Add image to canvas ----
  function addImageLayer(imageId: string) {
    const img = images.find((i) => i.image_id === imageId);
    if (!img) return;
    // Always use nobg version for compositing (transparent bg)
    const version = "nobg";
    const size = Math.round(canvasSize.w * 0.5);
    const offset = layers.length * 60;
    setLayers((prev) => [
      ...prev,
      {
        id: generateId(),
        imageId,
        version,
        x: Math.round((canvasSize.w - size) / 2) + offset,
        y: Math.round((canvasSize.h - size) / 2) + offset,
        width: size,
        height: size,
        filename: img.filename,
      },
    ]);
    setShowAddDropdown(false);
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

  // ---- Mouse event handlers for drag/resize ----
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

  const handleResizeMouseDown = useCallback(
    (e: React.MouseEvent, layerId: string, corner: "tl" | "tr" | "bl" | "br") => {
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
        aspectRatio: layer.width / layer.height,
      };
    },
    [layers],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (dragging.current) {
        const { layerId, startMouseX, startMouseY, layerX, layerY } = dragging.current;
        const dx = (e.clientX - startMouseX) / displayScale;
        const dy = (e.clientY - startMouseY) / displayScale;
        setLayers((prev) =>
          prev.map((l) =>
            l.id === layerId
              ? {
                  ...l,
                  x: Math.round(Math.max(0, Math.min(canvasSize.w - l.width, layerX + dx))),
                  y: Math.round(Math.max(0, Math.min(canvasSize.h - l.height, layerY + dy))),
                }
              : l,
          ),
        );
      } else if (resizing.current) {
        const { layerId, startMouseX, startMouseY, startW, startH, startX, startY, corner, aspectRatio } =
          resizing.current;
        const rawDx = (e.clientX - startMouseX) / displayScale;
        const rawDy = (e.clientY - startMouseY) / displayScale;

        // Use the larger delta, maintaining aspect ratio
        let newW = startW;
        let newH = startH;
        let newX = startX;
        let newY = startY;

        if (corner === "br") {
          newW = Math.max(50, startW + rawDx);
          newH = Math.round(newW / aspectRatio);
        } else if (corner === "bl") {
          newW = Math.max(50, startW - rawDx);
          newH = Math.round(newW / aspectRatio);
          newX = startX + startW - newW;
        } else if (corner === "tr") {
          newW = Math.max(50, startW + rawDx);
          newH = Math.round(newW / aspectRatio);
          newY = startY + startH - newH;
        } else if (corner === "tl") {
          newW = Math.max(50, startW - rawDx);
          newH = Math.round(newW / aspectRatio);
          newX = startX + startW - newW;
          newY = startY + startH - newH;
        }

        setLayers((prev) =>
          prev.map((l) =>
            l.id === layerId
              ? {
                  ...l,
                  x: Math.round(Math.max(0, newX)),
                  y: Math.round(Math.max(0, newY)),
                  width: Math.round(newW),
                  height: Math.round(newH),
                }
              : l,
          ),
        );
      }
    },
    [displayScale, canvasSize],
  );

  const handleMouseUp = useCallback(() => {
    dragging.current = null;
    resizing.current = null;
  }, []);

  // ---- Compose ----
  async function handleCompose() {
    if (layers.length === 0) return;
    setError(null);
    setProcessing(true);
    try {
      const apiLayers = layers.map((l) => ({
        image_id: l.imageId,
        version: l.version,
        x: l.x,
        y: l.y,
        width: l.width,
        height: l.height,
      }));
      const result = await composeImages(apiLayers, canvasSize.w, canvasSize.h, [255, 255, 255]);
      if (result.image_id) {
        // Add composed image to store
        const newEntry = {
          image_id: result.image_id,
          filename: `composed_${Date.now()}.png`,
          url: getImageUrl(result.image_id),
          versions: result.versions ?? [],
        };
        useAppStore.getState().addImages([newEntry]);
        setComposedUrl(getImageUrl(result.image_id, getLatestVersion(result.versions ?? [])));
      } else if (result.url) {
        setComposedUrl(result.url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Compose failed.");
    } finally {
      setProcessing(false);
    }
  }

  // ---- Canvas size helpers ----
  function applyCustomSize() {
    const w = parseInt(customW, 10);
    const h = parseInt(customH, 10);
    if (w > 0 && h > 0) {
      setCanvasSize({ w, h });
    }
  }

  // ---- Update selected layer position/size from inputs ----
  function updateSelectedLayer(field: keyof Pick<Layer, "x" | "y" | "width" | "height">, value: number) {
    if (!selectedLayerId) return;
    setLayers((prev) =>
      prev.map((l) => (l.id === selectedLayerId ? { ...l, [field]: Math.round(value) } : l)),
    );
  }

  const scaledW = Math.round(canvasSize.w * displayScale);
  const scaledH = Math.round(canvasSize.h * displayScale);

  return (
    <div className="flex gap-6 h-full min-h-0 px-4 py-6">
      {/* Left: canvas area */}
      <div
        ref={canvasContainerRef}
        className="flex-1 min-w-0 flex flex-col gap-3"
      >
        <div className="flex items-center gap-3 shrink-0 flex-wrap">
          <h1 className="text-xl font-semibold text-zinc-100">Compose</h1>
          {/* Canvas size presets */}
          <div className="flex gap-1.5 ml-auto">
            {CANVAS_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setCanvasSize({ w: p.w, h: p.h });
                  setShowCustom(false);
                }}
                className={`text-xs px-2.5 py-1 rounded-lg font-medium transition-colors ${
                  canvasSize.w === p.w && canvasSize.h === p.h && !showCustom
                    ? "bg-blue-600 text-white"
                    : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                }`}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowCustom((v) => !v)}
              className={`text-xs px-2.5 py-1 rounded-lg font-medium transition-colors ${
                showCustom ? "bg-blue-600 text-white" : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
              }`}
            >
              Custom
            </button>
          </div>
        </div>

        {/* Custom size inputs */}
        {showCustom && (
          <div className="flex items-center gap-2 shrink-0">
            <input
              type="number"
              value={customW}
              onChange={(e) => setCustomW(e.target.value)}
              className="w-20 bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs rounded px-2 py-1"
              placeholder="Width"
            />
            <span className="text-zinc-500 text-xs">×</span>
            <input
              type="number"
              value={customH}
              onChange={(e) => setCustomH(e.target.value)}
              className="w-20 bg-zinc-800 border border-zinc-700 text-zinc-200 text-xs rounded px-2 py-1"
              placeholder="Height"
            />
            <button
              type="button"
              onClick={applyCustomSize}
              className="text-xs bg-zinc-700 hover:bg-zinc-600 text-zinc-200 px-3 py-1 rounded-lg"
            >
              Apply
            </button>
          </div>
        )}

        {/* Canvas */}
        <div className="flex-1 min-h-0 flex items-center justify-center">
          <div
            style={{ width: scaledW, height: scaledH, minWidth: scaledW, minHeight: scaledH }}
            className="relative border border-zinc-600 rounded shadow-lg overflow-hidden select-none"
            ref={canvasRef}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            onClick={() => setSelectedLayerId(null)}
          >
            {/* Clean white background */}
            <div className="absolute inset-0 bg-white" />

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
                    cursor: dragging.current?.layerId === layer.id ? "grabbing" : "grab",
                    boxSizing: "border-box",
                    border: isSelected ? "2px solid #3b82f6" : "2px solid transparent",
                    zIndex: isSelected ? 10 : 1,
                  }}
                  onMouseDown={(e) => handleLayerMouseDown(e, layer.id)}
                >
                  <img
                    src={src}
                    alt={layer.filename}
                    style={{ width: "100%", height: "100%", objectFit: "contain", display: "block", pointerEvents: "none" }}
                    draggable={false}
                  />

                  {/* Resize handles (corners) */}
                  {isSelected &&
                    (["tl", "tr", "bl", "br"] as const).map((corner) => (
                      <div
                        key={corner}
                        style={{
                          position: "absolute",
                          width: 10,
                          height: 10,
                          background: "white",
                          border: "1.5px solid #52525b",
                          borderRadius: 2,
                          zIndex: 20,
                          cursor:
                            corner === "tl" || corner === "br"
                              ? "nwse-resize"
                              : "nesw-resize",
                          ...(corner === "tl" && { top: -5, left: -5 }),
                          ...(corner === "tr" && { top: -5, right: -5 }),
                          ...(corner === "bl" && { bottom: -5, left: -5 }),
                          ...(corner === "br" && { bottom: -5, right: -5 }),
                        }}
                        onMouseDown={(e) => handleResizeMouseDown(e, layer.id, corner)}
                      />
                    ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* Compose result preview */}
        {composedUrl && (
          <div className="shrink-0 mt-2 flex flex-col gap-2">
            <p className="text-xs text-zinc-400 font-medium">Composed Result:</p>
            <div className="rounded-xl overflow-hidden border border-zinc-700 bg-zinc-900 flex items-center justify-center max-h-32">
              <img src={composedUrl} alt="Composed result" className="max-h-32 object-contain" />
            </div>
          </div>
        )}
      </div>

      {/* Right: layer panel */}
      <div className="w-72 shrink-0 flex flex-col gap-5">
        {/* Layer list */}
        <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-4 flex flex-col gap-3 flex-1 min-h-0">
          <div className="flex items-center justify-between shrink-0">
            <h2 className="text-sm font-semibold text-zinc-200">Layers</h2>
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAddDropdown((v) => !v)}
                className="text-xs bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 rounded-lg font-medium transition-colors"
              >
                + Add Image
              </button>
              {showAddDropdown && bgRemovedImages.length > 0 && (
                <div className="absolute right-0 top-full mt-1 z-30 bg-zinc-800 border border-zinc-600 rounded-xl shadow-xl overflow-hidden min-w-48 max-h-56 overflow-y-auto">
                  {bgRemovedImages.map((img) => (
                    <button
                      key={img.image_id}
                      type="button"
                      onClick={() => addImageLayer(img.image_id)}
                      className="w-full flex items-center gap-2 px-3 py-2 hover:bg-zinc-700 text-left transition-colors"
                    >
                      <img
                        src={getImageUrl(img.image_id, "nobg")}
                        alt={img.filename}
                        className="w-8 h-8 object-contain rounded bg-white"
                      />
                      <span className="text-xs text-zinc-200 truncate max-w-32">{img.filename}</span>
                    </button>
                  ))}
                </div>
              )}
              {showAddDropdown && bgRemovedImages.length === 0 && (
                <div className="absolute right-0 top-full mt-1 z-30 bg-zinc-800 border border-zinc-600 rounded-xl shadow-xl px-4 py-3 text-xs text-zinc-400 min-w-48">
                  No bg-removed images yet. Go to Remove BG first.
                </div>
              )}
            </div>
          </div>

          {layers.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-6">
              No layers yet. Add an image to get started.
            </div>
          ) : (
            <div className="flex flex-col gap-1 overflow-y-auto flex-1 min-h-0">
              {/* Show in reverse order: last item = top/front layer */}
              {[...layers].reverse().map((layer, reversedIdx) => {
                const isSelected = layer.id === selectedLayerId;
                const originalIdx = layers.length - 1 - reversedIdx;
                return (
                  <div
                    key={layer.id}
                    onClick={() => setSelectedLayerId(layer.id)}
                    className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-blue-900/40 border border-blue-500/50"
                        : "hover:bg-zinc-800 border border-transparent"
                    }`}
                  >
                    <img
                      src={getImageUrl(layer.imageId, layer.version)}
                      alt={layer.filename}
                      className="w-9 h-9 object-cover rounded shrink-0"
                    />
                    <span className="text-xs text-zinc-200 truncate flex-1 min-w-0">{layer.filename}</span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {/* Up (toward front) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          moveLayerUp(layer.id);
                        }}
                        disabled={originalIdx === layers.length - 1}
                        title="Move forward"
                        className="p-0.5 rounded hover:bg-zinc-700 text-zinc-400 disabled:opacity-30 transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
                        </svg>
                      </button>
                      {/* Down (toward back) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          moveLayerDown(layer.id);
                        }}
                        disabled={originalIdx === 0}
                        title="Move backward"
                        className="p-0.5 rounded hover:bg-zinc-700 text-zinc-400 disabled:opacity-30 transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>
                      {/* Delete */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteLayer(layer.id);
                        }}
                        title="Remove layer"
                        className="p-0.5 rounded hover:bg-red-900/40 text-zinc-500 hover:text-red-400 transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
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
            <h2 className="text-sm font-semibold text-zinc-200">Position &amp; Size</h2>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { label: "X", field: "x" as const },
                  { label: "Y", field: "y" as const },
                  { label: "W", field: "width" as const },
                  { label: "H", field: "height" as const },
                ] as const
              ).map(({ label, field }) => (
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
          <p className="text-xs text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2 shrink-0">
            {error}
          </p>
        )}

        {/* Compose button */}
        <button
          type="button"
          onClick={handleCompose}
          disabled={processing || layers.length === 0}
          className="w-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-2 shrink-0"
        >
          {processing ? (
            <>
              <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Composing…
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 5a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm10 0a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1V5zM4 15a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zm10 0a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z"
                />
              </svg>
              Compose
            </>
          )}
        </button>

        {/* Navigation */}
        <div className="flex gap-2 mt-auto shrink-0">
          <button
            type="button"
            onClick={() => setStep(2)}
            className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
          <button
            type="button"
            onClick={() => setStep(4)}
            disabled={processing}
            className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1"
          >
            Next
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
