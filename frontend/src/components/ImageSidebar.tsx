import { useRef, useState } from "react";
import { useAppStore } from "../stores/appStore";
import { latestVersion } from "../lib/versions";
import { getImageUrl, uploadFiles, removeBg, deleteImage as deleteImageApi } from "../lib/api";

export function ImageSidebar() {
  const { images, activeImageId, setActiveImage, addImages, removeImage, updateImageVersions, bgSettings } = useAppStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleUpload(files: File[]) {
    setError(null);
    try {
      const { images: uploaded, problem } = await uploadFiles(files);
      addImages(uploaded);
      if (problem) setError(problem);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    }
  }

  async function handleRemoveBg(imageId: string) {
    setError(null);
    setProcessingId(imageId);
    try {
      const result = await removeBg(imageId, bgSettings.model, bgSettings.bgcolor);
      if (result.versions) updateImageVersions(imageId, result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Background removal failed.");
    } finally {
      setProcessingId(null);
    }
  }

  async function handleDelete(imageId: string) {
    setError(null);
    try {
      await deleteImageApi(imageId);
      removeImage(imageId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete that image.");
    }
  }

  return (
    <div className="w-56 bg-zinc-900 border-r border-zinc-700 overflow-y-auto p-3 flex flex-col gap-2">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => { if (e.target.files?.length) handleUpload(Array.from(e.target.files)); e.target.value = ""; }}
      />

      <div className="flex items-center justify-between mb-1">
        <h3 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
          Images ({images.length})
        </h3>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="text-xs bg-blue-600 hover:bg-blue-500 text-white px-2 py-1 rounded font-medium"
        >
          + Add
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-2 py-1.5">
          {error}
        </p>
      )}

      {images.map((img) => {
        const isActive = img.image_id === activeImageId;
        const versions = img.versions ?? [];
        const hasNobg = versions.includes("nobg");
        const latest = latestVersion(img);
        const isProcessing = processingId === img.image_id;

        return (
          <div
            key={img.image_id}
            onClick={() => setActiveImage(img.image_id)}
            className={`relative rounded-lg overflow-hidden border-2 transition-colors cursor-pointer group ${
              isActive ? "border-blue-500" : "border-transparent hover:border-zinc-600"
            }`}
          >
            <img
              src={getImageUrl(img, latest)}
              alt={img.filename}
              className="w-full aspect-square object-cover bg-zinc-800"
            />

            {/* Overlay controls */}
            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100">
              {/* Remove BG button (if not already done) */}
              {!hasNobg && !isProcessing && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); handleRemoveBg(img.image_id); }}
                  className="bg-blue-600 hover:bg-blue-500 text-white text-[10px] px-2 py-1 rounded font-medium"
                >
                  Remove BG
                </button>
              )}
              {isProcessing && (
                <span className="text-white text-[10px] bg-blue-600/80 px-2 py-1 rounded">Processing...</span>
              )}
              {hasNobg && (
                <span className="text-green-400 text-[10px] bg-black/60 px-2 py-1 rounded">BG Removed</span>
              )}
              {/* Delete button */}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); handleDelete(img.image_id); }}
                className="bg-red-600/80 hover:bg-red-500 text-white p-1 rounded"
                title="Delete"
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-xs text-zinc-300 px-2 py-1 truncate">
              {img.filename}
            </span>
          </div>
        );
      })}

      {images.length === 0 && (
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-zinc-700 rounded-lg py-6 text-center text-zinc-500 text-xs hover:border-zinc-500 transition-colors"
        >
          Click to add photos
        </button>
      )}
    </div>
  );
}
