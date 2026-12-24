import { addedLine } from "./groupShots";
import { newItemFrom, undoJoin, useGrouping } from "./grouper";
import { usePhotos } from "../studio/photos";
import { Button } from "../studio/ui";

/**
 * After a photo joins an item: "Added to Dell Latitude · 3 photos" with Undo and New item. It stays until
 * dismissed or the next photo comes, since two items of one kind taken back to back join too. A polite status,
 * so screen readers say it.
 */
export function JoinedLine() {
  const { line, dismiss } = useGrouping();
  const sent = usePhotos((s) => (line ? s.photos.find((p) => p.key === line.key)?.imageId !== undefined : false));
  if (!line) return <div role="status" aria-live="polite" className="sr-only" />;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 safe-bottom pointer-events-none px-3 pb-3 sm:pb-6">
      <div role="status" aria-live="polite" data-joined
        className="pointer-events-auto mx-auto w-full max-w-md flex flex-wrap items-center gap-x-2 gap-y-1 rounded-control border bg-panel shadow-float pl-4 pr-1 py-1">
        <span className="mr-auto py-2 text-sm font-semibold">{addedLine(line.name, line.count)}</span>
        {/* Once it's on the server, moving it needs the server's item moves: shown then, with them */}
        {!sent && (
          <>
            <Button kind="quiet" className="text-sm! min-h-11" onClick={() => void undoJoin(line.key, false)}>Undo</Button>
            <Button kind="quiet" className="text-sm! min-h-11" onClick={() => newItemFrom(line.key)}>New item</Button>
          </>
        )}
        <button type="button" aria-label="Dismiss" className="min-h-11 min-w-11 rounded-control text-lg outline-none focus-visible:ring-2 ring-accent" onClick={dismiss}>×</button>
      </div>
    </div>
  );
}
