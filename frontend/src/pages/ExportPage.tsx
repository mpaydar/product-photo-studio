import { useState } from "react";
import { useAppStore } from "../stores/appStore";
import { cropImage, exportImage, exportBatch, enhanceForMarketplace, getImageUrl } from "../lib/api";
import { BeforeAfterSlider } from "../components/BeforeAfterSlider";
import { CropOverlay } from "../components/CropOverlay";

type ResizePreset = {
  label: string;
  width: number;
  height: number;
};

const RESIZE_PRESETS: ResizePreset[] = [
  { label: "eBay", width: 1600, height: 1600 },
  { label: "FB Marketplace", width: 1200, height: 1200 },
  { label: "Square", width: 1080, height: 1080 },
  { label: "Original Size", width: 0, height: 0 },
];

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Returns the latest version string for an image (last in the versions array), or undefined */
function getLatestVersion(versions: string[]): string | undefined {
  return versions.length > 0 ? versions[versions.length - 1] : undefined;
}

/** Returns the original version (first in array) or undefined */
function getOriginalVersion(_versions: string[]): string | undefined {
  return undefined; // no version param = original
}

export function ExportPage() {
  const {
    images,
    activeImageId,
    exportSettings,
    setExportSettings,
    processing,
    setProcessing,
    setStep,
    updateImageVersions,
  } = useAppStore();

  const [showCrop, setShowCrop] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeImage = images.find((img) => img.image_id === activeImageId) ?? images[0] ?? null;

  const latestVersion = activeImage ? getLatestVersion(activeImage.versions) : undefined;
  const originalSrc = activeImage ? getImageUrl(activeImage.image_id, getOriginalVersion(activeImage.versions ?? [])) : null;
  const latestSrc = activeImage ? getImageUrl(activeImage.image_id, latestVersion) : null;

  async function handleCrop(x: number, y: number, w: number, h: number) {
    if (!activeImage) return;
    setError(null);
    setProcessing(true);
    try {
      const outputWidth = exportSettings.width > 0 ? exportSettings.width : undefined;
      const outputHeight = exportSettings.height > 0 ? exportSettings.height : undefined;
      const result = await cropImage(
        activeImage.image_id,
        x, y, w, h,
        outputWidth, outputHeight,
        latestVersion
      );
      if (result.versions) {
        updateImageVersions(activeImage.image_id, result.versions);
      }
      setShowCrop(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Crop failed.");
    } finally {
      setProcessing(false);
    }
  }

  async function handleDownload() {
    if (!activeImage) return;
    setError(null);
    setProcessing(true);
    try {
      const blob = await exportImage(
        activeImage.image_id,
        exportSettings.format,
        exportSettings.quality,
        latestVersion
      );
      const ext = exportSettings.format === "jpg" ? "jpg" : exportSettings.format;
      const baseName = activeImage.filename.replace(/\.[^.]+$/, "");
      downloadBlob(blob, `${baseName}.${ext}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setProcessing(false);
    }
  }

  async function handleDownloadAll() {
    if (images.length === 0) return;
    setError(null);
    setProcessing(true);
    try {
      const ids = images.map((img) => img.image_id);
      const blob = await exportBatch(
        ids,
        exportSettings.format,
        exportSettings.quality
      );
      downloadBlob(blob, `product-photos.zip`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Batch download failed.");
    } finally {
      setProcessing(false);
    }
  }

  const hasVersions = (activeImage?.versions?.length ?? 0) > 0;
  const showSlider = hasVersions && !showCrop && originalSrc && latestSrc;

  return (
    <div className="flex gap-6 h-full min-h-0 px-4 py-6">
      {/* Left: preview area */}
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        <div className="flex items-center justify-between shrink-0">
          <h1 className="text-xl font-semibold text-zinc-100">Export</h1>
          {activeImage && (
            <button
              type="button"
              onClick={() => setShowCrop((v) => !v)}
              className={`text-xs font-medium px-3 py-1.5 rounded-lg transition-colors ${
                showCrop
                  ? "bg-blue-600 text-white"
                  : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
              }`}
            >
              {showCrop ? "Cancel Crop" : "Crop"}
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0">
          {!activeImage ? (
            <div className="h-full bg-zinc-900 border border-zinc-700 rounded-xl flex items-center justify-center text-zinc-500 text-sm">
              No image selected
            </div>
          ) : showCrop && latestSrc ? (
            <CropOverlay
              imageSrc={latestSrc}
              onCrop={handleCrop}
            />
          ) : showSlider ? (
            <BeforeAfterSlider beforeSrc={originalSrc} afterSrc={latestSrc} />
          ) : latestSrc ? (
            <div className="h-full bg-zinc-950 rounded-xl overflow-hidden flex items-center justify-center">
              <img
                src={latestSrc}
                alt={activeImage.filename}
                className="max-w-full max-h-full object-contain"
              />
            </div>
          ) : null}
        </div>

        {activeImage && (
          <p className="text-xs text-zinc-500 shrink-0 truncate">{activeImage.filename}</p>
        )}
      </div>

      {/* Right: control panel */}
      <div className="w-72 shrink-0 flex flex-col gap-5">
        {/* Image selector */}
        {images.length > 1 && (
          <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-4 flex flex-col gap-2">
            <h2 className="text-sm font-semibold text-zinc-200">Images ({images.length})</h2>
            <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto">
              {images.map((img) => {
                const isActive = img.image_id === (activeImage?.image_id);
                return (
                  <button
                    key={img.image_id}
                    type="button"
                    onClick={() => useAppStore.getState().setActiveImage(img.image_id)}
                    className={`w-12 h-12 rounded-lg overflow-hidden border-2 transition-colors ${
                      isActive ? "border-blue-500" : "border-zinc-700 hover:border-zinc-500"
                    }`}
                  >
                    <img
                      src={getImageUrl(img.image_id, getLatestVersion(img.versions))}
                      alt={img.filename}
                      className="w-full h-full object-cover"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Marketplace Enhance */}
        <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-5 flex flex-col gap-4">
          <h2 className="text-sm font-semibold text-zinc-200">Marketplace Ready</h2>
          <p className="text-xs text-zinc-500 -mt-2">
            Auto-center, add padding & drop shadow for a professional look
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {([
              { key: "ebay", label: "eBay", sub: "1600×1600" },
              { key: "facebook", label: "FB Market", sub: "1200×1200" },
              { key: "amazon", label: "Amazon", sub: "2000×2000" },
              { key: "square", label: "Instagram", sub: "1080×1080" },
            ] as const).map((p) => (
              <button
                key={p.key}
                type="button"
                disabled={processing || !activeImage}
                onClick={async () => {
                  if (!activeImage) return;
                  setProcessing(true);
                  setError(null);
                  try {
                    const res = await enhanceForMarketplace(activeImage.image_id, p.key);
                    if (res.versions) {
                      updateImageVersions(activeImage.image_id, res.versions);
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Enhance failed.");
                  } finally {
                    setProcessing(false);
                  }
                }}
                className="px-2 py-2.5 rounded-lg text-xs font-medium transition-colors text-left leading-tight bg-zinc-800 hover:bg-blue-600 hover:text-white text-zinc-300 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span className="block">{p.label}</span>
                <span className="text-zinc-500 group-hover:text-blue-200">{p.sub}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Export settings */}
        <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-5 flex flex-col gap-5">
          <h2 className="text-sm font-semibold text-zinc-200">Export Settings</h2>

          {/* Resize presets */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-2 uppercase tracking-wide">
              Resize
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {RESIZE_PRESETS.map((preset) => {
                const isActive =
                  exportSettings.width === preset.width &&
                  exportSettings.height === preset.height;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setExportSettings({ width: preset.width, height: preset.height })
                    }
                    className={`px-2 py-2 rounded-lg text-xs font-medium transition-colors text-left leading-tight ${
                      isActive
                        ? "bg-blue-600 text-white"
                        : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                    }`}
                  >
                    <span className="block">{preset.label}</span>
                    {preset.width > 0 && (
                      <span className={`text-xs ${isActive ? "text-blue-200" : "text-zinc-500"}`}>
                        {preset.width}×{preset.height}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Format */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-2 uppercase tracking-wide">
              Format
            </label>
            <div className="flex gap-1.5">
              {(["png", "jpg", "webp"] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setExportSettings({ format: fmt })}
                  className={`flex-1 py-2 rounded-lg text-xs font-semibold uppercase transition-colors ${
                    exportSettings.format === fmt
                      ? "bg-blue-600 text-white"
                      : "bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {/* Quality slider (JPG / WebP only) */}
          {(exportSettings.format === "jpg" || exportSettings.format === "webp") && (
            <div>
              <label
                htmlFor="export-quality"
                className="block text-sm font-medium text-zinc-300 mb-1"
              >
                Quality: {exportSettings.quality}%
              </label>
              <input
                id="export-quality"
                type="range"
                min={10}
                max={100}
                step={1}
                value={exportSettings.quality}
                onChange={(e) => setExportSettings({ quality: Number(e.target.value) })}
                className="w-full accent-blue-500"
              />
              <div className="flex justify-between text-xs text-zinc-500 mt-1">
                <span>10</span>
                <span>100</span>
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <p className="text-xs text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          {/* Download buttons */}
          <button
            type="button"
            onClick={handleDownload}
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
              <>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Download
              </>
            )}
          </button>

          {images.length > 1 && (
            <button
              type="button"
              onClick={handleDownloadAll}
              disabled={processing}
              className="w-full bg-zinc-700 hover:bg-zinc-600 active:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-200 text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Download All as ZIP
            </button>
          )}
        </div>

        {/* Navigation */}
        <div className="flex gap-2 mt-auto">
          <button
            type="button"
            onClick={() => setStep(3)}
            className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-sm font-medium px-4 py-2.5 rounded-lg transition-colors flex items-center justify-center gap-1"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
        </div>
      </div>
    </div>
  );
}
