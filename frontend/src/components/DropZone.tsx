import { useCallback, useRef, useState } from "react";

interface DropZoneProps {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}

const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

function filterFiles(fileList: FileList | File[]): File[] {
  return Array.from(fileList).filter((f) => ACCEPTED.includes(f.type));
}

export function DropZone({ onFiles, disabled = false }: DropZoneProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      if (!disabled) setIsDragOver(true);
    },
    [disabled]
  );

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragOver(false);
      if (disabled) return;
      const files = filterFiles(e.dataTransfer.files);
      if (files.length > 0) onFiles(files);
    },
    [disabled, onFiles]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!e.target.files) return;
      const files = filterFiles(e.target.files);
      if (files.length > 0) onFiles(files);
      e.target.value = "";
    },
    [onFiles]
  );

  const handleClick = useCallback(() => {
    if (!disabled) inputRef.current?.click();
  }, [disabled]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleClick();
      }
    },
    [handleClick]
  );

  const baseClasses =
    "relative flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-16 cursor-pointer transition-colors select-none";

  const stateClasses = disabled
    ? "border-zinc-700 bg-zinc-900 opacity-50 cursor-not-allowed"
    : isDragOver
    ? "border-blue-500 bg-blue-500/10"
    : "border-zinc-700 bg-zinc-900 hover:border-zinc-500 hover:bg-zinc-800";

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label="Drop images here or click to browse"
      className={`${baseClasses} ${stateClasses}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={handleInputChange}
        disabled={disabled}
      />

      <svg
        className={`w-12 h-12 ${isDragOver ? "text-blue-400" : "text-zinc-500"}`}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.5}
          d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
        />
      </svg>

      <div className="text-center">
        <p className={`text-base font-medium ${isDragOver ? "text-blue-400" : "text-zinc-200"}`}>
          {isDragOver ? "Drop images here" : "Drag & drop images here"}
        </p>
        <p className="text-sm text-zinc-500 mt-1">
          or <span className="text-blue-400 underline">click to browse</span>
        </p>
      </div>

      <p className="text-xs text-zinc-600">JPG, PNG, WebP accepted</p>
    </div>
  );
}
