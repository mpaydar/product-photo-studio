import { useEffect, useRef, useState } from "react";
import { usePhotos, type StudioPhoto } from "./photos";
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
        <p className="font-semibold">Product Photo Studio</p>
        {missing && <Notice>That photo is no longer available. Please add it again.</Notice>}
        {problem && <Notice onClose={clearProblem}>{problem}</Notice>}

        <section className={`rounded-sheet border-2 border-dashed bg-panel px-5 py-10 sm:py-16 text-center ${dragging ? "border-accent bg-accent-soft" : ""}`}>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-balance">Add a photo of your item</h1>
          <p className="mt-3 max-w-md mx-auto text-muted text-pretty">
            The background is removed for you. Then change the background, touch it up, add text and save it for your listing.
          </p>
          <div className="mt-7 flex flex-col sm:flex-row justify-center gap-3 max-w-sm sm:max-w-none mx-auto">
            <Button kind="primary" icon="camera" className="min-h-14 hidden pointer-coarse:inline-flex" onClick={() => camera.current?.click()}>
              Take photo
            </Button>
            <Button icon="photos" className="min-h-14 px-6 pointer-fine:bg-accent pointer-fine:text-accent-ink" onClick={() => library.current?.click()}>
              Choose photos
            </Button>
          </div>
          <p className="mt-4 text-sm text-muted hidden pointer-fine:block">You can also drop photos here or paste one.</p>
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
                        {STATUS[photo.status] || "Ready to edit"}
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

        <p className="text-sm text-muted">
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
