import { useRef, useState } from "react";
import { useAppStore } from "../stores/appStore";
import { inpaint, getImageUrl } from "../lib/api";
import { InpaintCanvas } from "../components/InpaintCanvas";

export function TouchUpPage() {
  const {
    images,
    activeImageId,
    inpaintSettings,
    setInpaintSettings,
    processing,
    setProcessing,
    updateImageVersions,
    setStep,
  } = useAppStore();

  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);

  const activeImage = images.find((img) => img.image_id === activeImageId) ?? images[0] ?? null;

  // Use latest available version: inpainted > nobg > bg_removed > original
  function getSourceVersion(versions: string[]): string | undefined {
    if (versions.includes("inpainted")) return "inpainted";
    if (versions.includes("nobg")) return "nobg";
    if (versions.includes("bg_removed")) return "bg_removed";
    return undefined;
  }

  const sourceVersion = activeImage ? getSourceVersion(activeImage.versions ?? []) : undefined;
  // Add cache-busting timestamp so the canvas reloads after inpainting
  const [cacheKey, setCacheKey] = useState(0);
  const imageSrc = activeImage ? getImageUrl(activeImage.image_id, sourceVersion) + `&_t=${cacheKey}` : null;

  async function handleErase() {
    const mask = maskCanvasRef.current;
    if (!mask || !activeImage) return;

    setError(null);
    setProcessing(true);
    try {
      // Export mask as base64 PNG data URL, extract base64 portion
      const dataUrl = mask.toDataURL("image/png");
      const base64 = dataUrl.split(",")[1];

      const result = await inpaint(activeImage.image_id, base64, sourceVersion);
      if (result.versions) {
        updateImageVersions(activeImage.image_id, result.versions);
        setCacheKey((k) => k + 1); // force canvas to reload with new image
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Inpainting failed.");
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="flex gap-6 h-full min-h-0 px-4 py-6">
      {/* Left: canvas */}
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-zinc-100 shrink-0">Touch Up</h1>

        {imageSrc ? (
          <div className="flex-1 min-h-0">
            <InpaintCanvas
              imageSrc={imageSrc}
              brushSize={inpaintSettings.brushSize}
              maskCanvasRef={maskCanvasRef}
            />
          </div>
        ) : (
          <div className="flex-1 bg-zinc-900 border border-zinc-700 rounded-xl flex items-center justify-center text-zinc-500 text-sm">
            No image selected
          </div>
        )}

        {activeImage && (
          <p className="text-xs text-zinc-500 shrink-0 truncate">{activeImage.filename}</p>
        )}
      </div>

      {/* Right: controls */}
      <div className="w-72 shrink-0 flex flex-col gap-5">
        <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-5 flex flex-col gap-5">
          <h2 className="text-sm font-semibold text-zinc-200">Settings</h2>

          {/* Brush size */}
          <div>
            <label htmlFor="brush-size" className="block text-sm font-medium text-zinc-300 mb-1">
              Brush Size: {inpaintSettings.brushSize}px
            </label>
            <input
              id="brush-size"
              type="range"
              min={5}
              max={100}
              value={inpaintSettings.brushSize}
              onChange={(e) => setInpaintSettings({ brushSize: Number(e.target.value) })}
              className="w-full accent-blue-500"
            />
          </div>

          {/* Instructions */}
          <div className="text-xs text-zinc-400 leading-relaxed bg-zinc-800 rounded-lg px-3 py-2.5">
            <p className="font-medium text-zinc-300 mb-1">How to use:</p>
            <ul className="space-y-0.5 list-disc list-inside">
              <li>Paint over areas you want to remove</li>
              <li>Red overlay shows the selected area</li>
              <li>Use Undo / Redo to adjust your mask</li>
              <li>Press Clear to start over</li>
            </ul>
            <p className="mt-2 text-zinc-500">
              Shortcuts: <kbd className="bg-zinc-700 px-1 rounded">⌘Z</kbd> undo &nbsp;
              <kbd className="bg-zinc-700 px-1 rounded">⌘⇧Z</kbd> redo
            </p>
          </div>

          {/* Error */}
          {error && (
            <p className="text-xs text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          {/* Erase button */}
          <button
            type="button"
            onClick={handleErase}
            disabled={processing || !activeImage}
            className="w-full bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            {processing ? (
              <>
                <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                Processing…
              </>
            ) : (
              "Erase Selected Areas"
            )}
          </button>
        </div>

        {/* Navigation */}
        <div className="flex gap-2 mt-auto">
          <button
            type="button"
            onClick={() => setStep(1)}
            className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
          <button
            type="button"
            onClick={() => setStep(3)}
            disabled={processing}
            className="flex-1 bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-200 text-sm font-medium px-4 py-2.5 rounded-lg transition-colors"
          >
            Skip
          </button>
          <button
            type="button"
            onClick={() => setStep(3)}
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
