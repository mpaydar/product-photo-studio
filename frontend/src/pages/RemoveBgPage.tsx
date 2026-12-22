import { useState } from "react";
import { useAppStore } from "../stores/appStore";
import { removeBg, removeBgBatch, getImageUrl } from "../lib/api";
import { BackgroundPicker } from "../components/BackgroundPicker";

export function RemoveBgPage() {
  const {
    images,
    activeImageId,
    setActiveImage,
    bgSettings,
    setBgSettings,
    bgModels,
    bgModelsStatus,
    loadBgModels,
    processing,
    setProcessing,
    updateImageVersions,
    setStep,
  } = useAppStore();

  const [error, setError] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);

  const activeImage = images.find((img) => img.image_id === activeImageId) ?? images[0] ?? null;
  const hasBgRemoved = activeImage?.versions.includes("nobg") ?? false;

  async function handleRemoveBg() {
    if (!activeImage) return;
    setError(null);
    setProcessing(true);
    try {
      const result = await removeBg(activeImage.image_id, bgSettings.model, bgSettings.bgcolor);
      if (result.versions) {
        updateImageVersions(activeImage.image_id, result);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Background removal failed.");
    } finally {
      setProcessing(false);
    }
  }

  async function handleApplyAll() {
    if (images.length === 0) return;
    setError(null);
    setProcessing(true);
    try {
      const result = await removeBgBatch(
        images.map((i) => i.image_id),
        bgSettings.model,
        bgSettings.bgcolor,
      );
      if (Array.isArray(result.results)) {
        const results = result.results as {
          image_id: string;
          versions?: string[];
          version_revisions?: Record<string, number>;
          error?: string;
        }[];
        const failed = results.filter((r) => r.error).length;
        if (failed > 0) setError(`${failed} of ${results.length} images couldn't be processed.`);
        for (const r of results) {
          if (r.versions) {
            updateImageVersions(r.image_id, { versions: r.versions, version_revisions: r.version_revisions });
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Batch processing failed.");
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="flex gap-6 h-full min-h-0 px-4 py-6">
      {/* Left: image preview */}
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-zinc-100 shrink-0">Remove Background</h1>

        {/* Thumbnail strip */}
        {images.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1 shrink-0">
            {images.map((img) => (
              <button
                key={img.image_id}
                type="button"
                onClick={() => setActiveImage(img.image_id)}
                className={[
                  "shrink-0 w-16 h-16 rounded-lg border-2 overflow-hidden transition-all",
                  img.image_id === (activeImage?.image_id ?? "")
                    ? "border-blue-500"
                    : "border-zinc-700 hover:border-zinc-500",
                ].join(" ")}
              >
                <img
                  src={getImageUrl(img)}
                  alt={img.filename}
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* Main preview */}
        <div className="relative flex-1 min-h-0 bg-zinc-900 border border-zinc-700 rounded-xl overflow-hidden">
          {activeImage ? (
            <div className="w-full h-full flex items-center justify-center">
              <img
                src={
                  hasBgRemoved && !showOriginal
                    ? getImageUrl(activeImage, "nobg")
                    : getImageUrl(activeImage)
                }
                alt={activeImage.filename}
                className="max-w-full max-h-full object-contain"
              />
            </div>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-zinc-500 text-sm">
              No image selected
            </div>
          )}
          {hasBgRemoved && (
            <button
              type="button"
              onMouseDown={() => setShowOriginal(true)}
              onMouseUp={() => setShowOriginal(false)}
              onMouseLeave={() => setShowOriginal(false)}
              className="absolute top-3 right-3 bg-black/60 text-white text-xs px-3 py-1.5 rounded-lg select-none"
            >
              {showOriginal ? "Original" : "Hold to compare"}
            </button>
          )}
        </div>

        {activeImage && (
          <p className="text-xs text-zinc-500 shrink-0 truncate">{activeImage.filename}</p>
        )}
      </div>

      {/* Right: controls */}
      <div className="w-72 shrink-0 flex flex-col gap-5">
        <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-5 flex flex-col gap-5">
          <h2 className="text-sm font-semibold text-zinc-200">Settings</h2>

          {/* Model selector */}
          <div>
            <label htmlFor="bg-model" className="block text-sm font-medium text-zinc-300 mb-1">
              Model
            </label>
            <select
              id="bg-model"
              value={bgSettings.model ?? ""}
              onChange={(e) => setBgSettings({ model: e.target.value })}
              disabled={processing || bgModels.length === 0}
              className="w-full bg-zinc-800 border border-zinc-700 text-zinc-100 text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
            >
              {bgModels.length > 0 ? (
                bgModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))
              ) : (
                <option value="">{bgModelsStatus === "loading" ? "Loading…" : "Server default"}</option>
              )}
            </select>
            {bgModelsStatus === "error" && (
              <p className="text-xs text-zinc-400 mt-1">
                Couldn't load the model list.{" "}
                <button type="button" onClick={() => void loadBgModels()} className="text-blue-400 hover:underline">
                  Retry
                </button>
              </p>
            )}
          </div>

          {/* Background color picker */}
          <BackgroundPicker />

          {/* Error */}
          {error && (
            <p className="text-xs text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          {/* Action buttons */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={handleRemoveBg}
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
                "Remove Background"
              )}
            </button>

            {images.length > 1 && (
              <button
                type="button"
                onClick={handleApplyAll}
                disabled={processing}
                className="w-full bg-zinc-700 hover:bg-zinc-600 active:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-100 text-sm font-medium px-4 py-2.5 rounded-lg transition-colors"
              >
                Apply to All ({images.length})
              </button>
            )}
          </div>
        </div>

        {/* Navigation */}
        <div className="flex gap-2 mt-auto">
          <button
            type="button"
            onClick={() => setStep(0)}
            className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
          <button
            type="button"
            onClick={() => setStep(2)}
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
