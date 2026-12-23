import { useEffect, useState } from "react";
import { usePhotos } from "./photos";
import { busyTarget } from "./shortcuts";

/** "2 photos deleted · Undo": what went, said once however many deletes came in a row. */
export const deletedLine = (count: number) => (count === 1 ? "Photo deleted" : `${count} photos deleted`);

/**
 * Undo for a few seconds after photos are deleted. The time (kept by the photos store, so it runs on any
 * screen) stops while the pointer is on it or Undo has focus, but never past what the server keeps;
 * Ctrl/⌘+Z also undoes while it shows. Another delete meanwhile joins it and starts the time again.
 */
export function DeletedToast({ bottom }: { bottom?: number }) {
  const deleted = usePhotos((s) => s.deleted);
  const { undoDelete, holdDeleted } = usePhotos.getState();
  const [held, setHeld] = useState({ pointer: false, focus: false });
  const paused = held.pointer || held.focus;
  useEffect(() => {
    holdDeleted(paused);
  }, [paused, holdDeleted, deleted?.at]);
  // Gone from the screen: the time runs on
  useEffect(() => () => holdDeleted(false), [holdDeleted]);
  useEffect(() => {
    if (!deleted) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !busyTarget(e.target)) {
        e.preventDefault();
        void undoDelete();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleted, undoDelete]);
  if (!deleted || deleted.photos.length === 0) return null;
  return (
    <div role="status" aria-live="polite" style={bottom ? { bottom } : undefined}
      onPointerEnter={() => setHeld((h) => ({ ...h, pointer: true }))} onPointerLeave={() => setHeld((h) => ({ ...h, pointer: false }))}
      className="fixed z-40 inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto w-fit max-w-[calc(100%-1.5rem)] flex items-center gap-1 rounded-sheet bg-ink text-white shadow-float pl-4 pr-1 py-1">
      <span className="text-sm">{deletedLine(deleted.photos.length)}</span>
      <span aria-hidden className="text-sm opacity-60">·</span>
      <button type="button" className="min-h-11 px-3 font-semibold underline underline-offset-2 rounded-control outline-none focus-visible:ring-2 ring-white"
        onFocus={() => setHeld((h) => ({ ...h, focus: true }))} onBlur={() => setHeld((h) => ({ ...h, focus: false }))}
        onClick={() => void undoDelete()}>Undo</button>
    </div>
  );
}
