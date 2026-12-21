import { useState } from "react";
import { DropZone } from "../components/DropZone";
import { uploadFiles } from "../lib/api";
import { useAppStore } from "../stores/appStore";

export function UploadPage() {
  const { images, addImages, setStep, processing, setProcessing } = useAppStore();
  const [error, setError] = useState<string | null>(null);

  async function handleFiles(files: File[]) {
    setError(null);
    setProcessing(true);
    try {
      const { images: uploaded, problem } = await uploadFiles(files);
      addImages(uploaded);
      if (problem) setError(problem);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed. Please try again.");
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto py-10 px-4 flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-100">Upload Product Photos</h1>
        <p className="text-zinc-400 mt-1 text-sm">
          Add JPG, PNG, or WebP images to get started. You can upload multiple files at once.
        </p>
      </div>

      <DropZone onFiles={handleFiles} disabled={processing} />

      {error && (
        <p className="text-sm text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-4 py-2">
          {error}
        </p>
      )}

      {processing && (
        <div className="flex items-center gap-2 text-zinc-400 text-sm">
          <svg
            className="animate-spin w-4 h-4 text-blue-500"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
          Uploading…
        </div>
      )}

      {images.length > 0 && (
        <div className="flex items-center justify-between bg-zinc-900 border border-zinc-700 rounded-xl px-5 py-4">
          <span className="text-zinc-300 text-sm">
            <span className="font-semibold text-zinc-100">{images.length}</span>{" "}
            {images.length === 1 ? "image" : "images"} ready
          </span>

          <button
            type="button"
            onClick={() => setStep(1)}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white text-sm font-medium px-5 py-2 rounded-lg transition-colors"
          >
            Next: Remove Background
            <svg
              className="w-4 h-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 5l7 7-7 7"
              />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
