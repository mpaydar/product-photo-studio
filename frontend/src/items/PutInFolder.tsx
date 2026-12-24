import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { photoUrl } from "../studio/server";
import { Button } from "../studio/ui";
import { moveBack, moveToItem, newItemOf, type Moved } from "./api";
import { folderName, isFolder, photoCount, suggestName } from "./folders";
import { whyNot } from "./problems";
import type { Item } from "./shots";

/** "3 photos added to Dell Latitude 7490". */
export const addedLine = (count: number, name: string) => `${count === 1 ? "1 photo" : `${count} photos`} added to ${name}`;

/**
 * Put in folder (UX folders): "+ New folder" first, with a suggested name to edit, then the folders as tiles.
 * Tapping one moves the photos there; a photo is in one folder at a time.
 */
export function PutInFolder({ items, photoIds, suggest, onDone, onClose }: {
  items: Item[];
  photoIds: string[];
  /** The listing's title or the category, for New folder's name. */
  suggest?: { title?: string; category?: string | null };
  onDone: (moved: Moved, name: string) => void;
  onClose: () => void;
}) {
  const folders = items.filter(isFolder);
  const [naming, setNaming] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  const go = async (move: () => Promise<Moved>, name: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      onDone(await move(), name);
    } catch (err) {
      setProblem(`The photos couldn't be moved. ${whyNot(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} data-put-in-folder
          className="fixed z-50 inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-[36rem] rounded-t-sheet sm:rounded-sheet bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] outline-none">
          <Dialog.Title className="text-[19px] font-bold mb-3">Put {photoCount(photoIds.length)} in a folder</Dialog.Title>
          {naming !== undefined ? (
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              const name = naming.trim() || suggestName(folders, suggest);
              void go(() => newItemOf(name, photoIds), name);
            }}>
              <label className="block text-sm font-semibold" htmlFor="folder-name">Folder name</label>
              <input id="folder-name" autoFocus value={naming} onChange={(e) => setNaming(e.target.value)} maxLength={200}
                className="w-full min-h-11 rounded-control border bg-paper px-3 text-base outline-none focus-visible:ring-2 ring-accent" />
              <div className="flex gap-2">
                <Button type="submit" kind="primary" className="flex-1 min-h-11" disabled={busy}>Create</Button>
                <Button type="button" className="flex-1 min-h-11" onClick={() => setNaming(undefined)}>Back</Button>
              </div>
            </form>
          ) : (
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <li>
                <button type="button" disabled={busy} onClick={() => setNaming(suggestName(folders, suggest))}
                  className="w-full aspect-square rounded-card border-2 border-dashed border-control p-3 flex flex-col justify-end text-left outline-none focus-visible:ring-2 ring-accent">
                  <span className="font-semibold">+ New folder</span>
                </button>
              </li>
              {folders.map((f, i) => (
                <li key={f.id}>
                  <button type="button" disabled={busy} data-folder-choice={f.id} onClick={() => void go(() => moveToItem(f, photoIds), folderName(f, i))}
                    className="w-full text-left rounded-card outline-none focus-visible:ring-2 ring-accent">
                    <img src={photoUrl(f.photo_ids[0], { preview: true })} alt="" className="aspect-square w-full object-contain rounded-control border bg-paper" />
                    <span className="block truncate pt-1.5 text-sm font-medium">{folderName(f, i)}</span>
                    <span className="block text-sm text-muted">{photoCount(f.photo_ids.length)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {problem && <p role="alert" className="mt-3 text-sm text-warn">{problem}</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** "3 photos added to Dell Latitude 7490 · Undo", for 6 seconds. */
export function MovedToast({ moved, onUndone, onGone, bottom }: { moved: { moved: Moved; name: string; count: number }; onUndone: () => void; onGone: () => void; bottom?: number }) {
  const [problem, setProblem] = useState<string>();
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    const timer = setTimeout(() => gone.current(), problem ? 8000 : 6000);
    return () => clearTimeout(timer);
  }, [moved, problem]);
  return (
    <div role="status" aria-live="polite" data-moved-toast style={bottom ? { bottom } : undefined}
      className="fixed z-40 inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto w-fit max-w-[calc(100%-1.5rem)] flex items-center gap-1 rounded-sheet bg-toast text-ink shadow-float pl-4 pr-1 py-1">
      <span className="text-sm">{problem ?? addedLine(moved.count, moved.name)}</span>
      {!problem && <>
        <span aria-hidden className="text-sm opacity-60">·</span>
        <button type="button" className="min-h-11 px-3 font-semibold underline underline-offset-2 rounded-control outline-none focus-visible:ring-2 ring-white"
          onClick={() => moveBack(moved.moved).then(onUndone, () => setProblem("Too late to undo: the folder changed since."))}>Undo</button>
      </>}
    </div>
  );
}
