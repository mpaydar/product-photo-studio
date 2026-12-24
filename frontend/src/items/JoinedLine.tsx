import { addedLine } from "./groupShots";
import { newItemFrom, splitOff, undoJoin, useGrouping } from "./grouper";
import { usePhotos } from "../studio/photos";
import { Button } from "../studio/ui";
import { useSyncExternalStore } from "react";

const onHash = (f: () => void) => {
  window.addEventListener("hashchange", f);
  return () => window.removeEventListener("hashchange", f);
};

/**
 * After a photo joins an item: "Added to Dell Latitude · 3 photos" with Undo and New item. It stays until
 * dismissed or the next photo comes, since two items of one kind taken back to back join too. A polite status,
 * so screen readers say it.
 */
export function JoinedLine() {
  const { line, moving, dismiss } = useGrouping();
  const imageId = usePhotos((s) => (line ? s.photos.find((p) => p.key === line.key)?.imageId : undefined));
  const hash = useSyncExternalStore(onHash, () => window.location.hash);
  // Never moved while it's open in the editor: Undo and New item come back on Home
  const open = line !== undefined && hash.startsWith(`#/photo/${line.key}`);
  if (!line && !moving) return <div role="status" aria-live="polite" className="sr-only" />;
  const split = (startNew: boolean) => {
    if (!line) return;
    // Still being sent: it goes on its own, no move needed
    if (!imageId) return void (startNew ? newItemFrom(line.key) : undoJoin(line.key, false));
    void splitOff(line.key, imageId, startNew);
  };
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 safe-bottom pointer-events-none px-3 pb-3 sm:pb-6">
      <div role="status" aria-live="polite" data-joined
        className="pointer-events-auto mx-auto w-full max-w-md flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control border bg-panel shadow-float pl-4 pr-1 py-1">
        <span className="mr-auto py-2 text-sm font-semibold">{line ? addedLine(line.name, line.count) : moving}</span>
        {line && open && <span className="text-sm text-muted py-2">Undo from Home</span>}
        {line && !open && (
          <>
            <Button kind="quiet" className="text-sm! min-h-11" onClick={() => split(false)}>Undo</Button>
            <Button kind="quiet" className="text-sm! min-h-11" onClick={() => split(true)}>New item</Button>
          </>
        )}
        {moving !== "Moving…" && (
          <button type="button" aria-label="Dismiss" className="min-h-11 min-w-11 rounded-control text-lg outline-none focus-visible:ring-2 ring-accent" onClick={dismiss}>×</button>
        )}
      </div>
    </div>
  );
}
