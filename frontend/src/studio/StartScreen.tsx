import { useEffect, useRef, useState } from "react";
import { usePhotos, type StudioPhoto } from "./photos";
import { hasStartPicture, StartPicture } from "./StartPicture";
import { Button, IconButton, Notice } from "./ui";

const ACCEPT = "image/jpeg,image/png,image/webp";

const STATUS: Record<StudioPhoto["status"], string> = {
  uploading: "Uploading…",
  waiting: "Waiting its turn",
  removing: "Removing background…",
  ready: "",
  failed: "Needs attention",
};

export function StartScreen({ missing }: { missing: boolean }) {
  const { photos, problem, add, remove, clearProblem } = usePhotos();
  const [dragging, setDragging] = useState(false);
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  const pick = (list: FileList | null | undefined) => {
    const files = [...(list ?? [])];
    if (files.length === 0) return;
    const keys = add(files);
    if (keys.length === 1) window.location.hash = `/photo/${keys[0]}`;
  };
  const latestPick = useRef(pick);
  useEffect(() => {
    latestPick.current = pick;
  });

  // Dropping or pasting works anywhere on the page
  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      latestPick.current(e.dataTransfer?.files);
    };
    const paste = (e: ClipboardEvent) => latestPick.current(e.clipboardData?.files);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, []);

  const input = (ref: typeof library, options: { capture?: "environment"; multiple?: boolean }) => (
    <input ref={ref} type="file" accept={ACCEPT} hidden {...options} onChange={(e) => {
      pick(e.target.files);
      e.target.value = ""; // So the same photo can be picked again
    }} />
  );

  return (
    <div className="min-h-dvh safe-top safe-bottom">
      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-6 lg:py-12 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-x-3 whitespace-nowrap">
          <p className="font-bold shrink-0">Product Photo Studio</p>
          {/* Only set for trial versions */}
          {import.meta.env.VITE_PREVIEW_NOTE && <p className="text-[13px] text-muted">{import.meta.env.VITE_PREVIEW_NOTE}</p>}
        </div>
        {missing && <Notice>That photo is no longer available. Please add it again.</Notice>}
        {problem && <Notice onClose={clearProblem}>{problem}</Notice>}

        <section className={`rounded-sheet py-4 lg:py-10 ${hasStartPicture ? "lg:grid lg:grid-cols-2 lg:gap-12 lg:items-center" : ""} ${dragging ? "bg-accent-soft outline-2 outline-dashed outline-accent outline-offset-8" : ""}`}>
          <div>
          <h1 className="font-display font-[850] text-[46px] lg:text-[clamp(52px,5.6vw,88px)] leading-[0.95] tracking-[-0.02em] max-w-[13ch] text-balance" style={{ fontStretch: "80%" }}>
            Make your item look worth buying.
          </h1>
          <p className="mt-5 max-w-md text-muted text-pretty lg:text-lg">
            Add a photo. The background is removed for you, then pick a look and save it for your listing.
          </p>
          <div className="mt-7 flex flex-col sm:flex-row gap-3 max-w-sm sm:max-w-none">
            <Button kind="primary" icon="camera" className="min-h-14.5 px-7! text-[19px]! hidden pointer-coarse:inline-flex" onClick={() => camera.current?.click()}>
              Take photo
            </Button>
            <Button icon="photos" className="min-h-14.5 px-7! text-[19px]! font-bold! pointer-fine:bg-accent pointer-fine:border-accent pointer-fine:text-accent-ink" onClick={() => library.current?.click()}>
              Choose photos
            </Button>
          </div>
          <p className="mt-4 text-sm text-muted hidden pointer-fine:block">You can also drop photos here or paste one.</p>
          </div>
          <StartPicture className="mt-8 lg:mt-0" />
          {input(camera, { capture: "environment" })}
          {input(library, { multiple: true })}
        </section>

        {photos.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold mb-3">Your photos</h2>
            <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {photos.map((photo) => (
                <li key={photo.key} className="relative rounded-control border bg-panel overflow-hidden">
                  <a href={`#/photo/${photo.key}`} className="block outline-none focus-visible:ring-2 ring-inset ring-accent">
                    <Thumb photo={photo} />
                    <span className="block pl-3 pr-12 py-2.5 text-sm">
                      <span className="block truncate font-medium">{photo.name}</span>
                      <span className={`block truncate ${photo.status === "failed" ? "text-warn" : "text-muted"}`}>
                        {STATUS[photo.status] || (photo.stopped && !photo.cutoutRevision ? "Background kept" : "Ready to edit")}
                      </span>
                    </span>
                  </a>
                  <IconButton icon="trash" label={`Delete ${photo.name}`} className="absolute bottom-1.5 right-0.5 text-muted" onClick={() => {
                    if (window.confirm(`Delete ${photo.name} and its edits?`)) void remove(photo.key);
                  }} />
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="text-sm text-muted hidden lg:block">
          Need to combine photos or export many at once?{" "}
          <a href="#/classic" className="underline underline-offset-2 inline-block py-3">Open the earlier version</a>
        </p>
      </main>
    </div>
  );
}

function Thumb({ photo }: { photo: StudioPhoto }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (photo.thumb || !photo.file) return;
    const next = URL.createObjectURL(photo.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [photo.thumb, photo.file]);
  const src = photo.thumb ?? url;
  return (
    <span className="block aspect-square checkerboard">
      {src && <img src={src} alt="" className="size-full object-contain" />}
    </span>
  );
}
