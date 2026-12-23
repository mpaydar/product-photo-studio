import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { useCollages, keptInCollages, type SavedCollage } from "../collage/collages";
import { deleteImage } from "../lib/api";
import { ApiError } from "../lib/http";
import { usePhotos } from "./photos";
import { Button } from "./ui";

const usesPhoto = (c: SavedCollage, imageId: string) => !!c.picture?.layers.some((l) => l.photo.imageId === imageId) || !!c.purge?.includes(imageId);

/**
 * "Delete X and its listing draft?" as a dialog of our own, the same on the start screen, in the editor's menu and
 * in the draft's Delete now. Focus starts on Keep; Escape or a tap outside means Keep; focus stays inside.
 * When collages use the photo, an unticked box takes it out of them too, for good, before the photo is deleted.
 */
export function DeleteDialog({ name, imageId, title, onDelete, onClose }: {
  name: string;
  /** In place of "Delete X and its listing draft?", such as for several photos at once. */
  title?: string;
  imageId: string | undefined;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [alsoCollages, setAlsoCollages] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [total, setTotal] = useState(0);
  const collages = useCollages((s) => s.collages);
  const using = imageId ? collages.filter((c) => usesPhoto(c, imageId)) : [];
  const deletedToo = using.flatMap((c) => {
    const left = c.picture ? c.picture.layers.filter((l) => l.photo.imageId !== imageId).length : 2;
    return left < 2 ? [`Collage ${collages.length - collages.indexOf(c)} has only ${c.picture?.layers.length} photos, so it will be deleted too.`] : [];
  });
  const kept = keptInCollages(imageId);

  const sizeOf = (id: string) => {
    const p = usePhotos.getState().photos.find((x) => x.imageId === id);
    return p?.width && p.height ? { width: p.width, height: p.height } : undefined;
  };
  // Out of every collage first; the photo is deleted only when that worked everywhere
  const deleteForGood = async (id: string) => {
    const before = total || using.length;
    setTotal(before);
    for (let round = 0; round < 2; round++) {
      const out = await useCollages.getState().takeOut(id, sizeOf);
      if (out.problem) {
        const left = useCollages.getState().collages.filter((c) => usesPhoto(c, id)).length;
        const doneAll = Math.max(0, before - left);
        setProblem(out.problem === "conflict"
          ? "A collage that uses this photo was changed in another window. Reload the page, then delete again."
          : `Removed from ${doneAll} of ${before} collage${before === 1 ? "" : "s"}. Couldn't reach the server for the ${left === 1 ? "other" : `other ${left}`}, so the photo isn't deleted yet.`);
        return false;
      }
      try {
        await deleteImage(id, false);
        return true;
      } catch (err) {
        // A collage saved on another device still uses it: those are fetched, then taken out too
        if (round === 0 && err instanceof ApiError && err.status === 409) {
          await useCollages.getState().pull();
          continue;
        }
        if (err instanceof ApiError && err.status === 404) return true;
        setProblem("Couldn't reach the server, so the photo isn't deleted yet.");
        return false;
      }
    }
    return false;
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !busy && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content role="alertdialog" aria-describedby={undefined}
          // Escape closes only this dialog, never the sheet it was opened from
          onEscapeKeyDown={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>("[data-keep]")?.focus();
        }}
          className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md rounded-sheet bg-panel p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3 outline-none">
          <Dialog.Title className="text-base font-semibold">{title ?? `Delete ${name} and its listing draft?`}</Dialog.Title>
          <p className="text-sm">This can't be undone.{alsoCollages ? "" : kept}</p>
          {using.length > 0 && (
            <div className="space-y-1">
              <label className="flex min-h-11 items-center gap-3 rounded-control -mx-1 px-1 cursor-pointer text-sm">
                <input type="checkbox" className="size-5 shrink-0 accent-warn" checked={alsoCollages} disabled={busy}
                  onChange={(e) => { setAlsoCollages(e.target.checked); setProblem(undefined); }} />
                Also remove it from the {using.length === 1 ? "collage" : `${using.length} collages`}
              </label>
              {alsoCollages && (
                <div className="space-y-1 text-sm text-muted">
                  {deletedToo.map((line) => <p key={line}>{line}</p>)}
                  <p>Pictures you've already saved or posted aren't changed.</p>
                </div>
              )}
            </div>
          )}
          {problem && <p role="alert" className="text-sm text-warn">{problem}</p>}
          <div className="flex gap-2 *:flex-1">
            <Button kind="primary" className="min-h-11 bg-warn! border-warn!" disabled={busy} onClick={async () => {
              setBusy(true);
              setProblem(undefined);
              if (alsoCollages && imageId && using.length > 0 && !(await deleteForGood(imageId))) {
                setBusy(false);
                return;
              }
              onDelete();
            }}>{problem ? "Try again" : busy ? "Deleting…" : "Delete"}</Button>
            <Button data-keep className="min-h-11" disabled={busy} onClick={onClose}>Keep</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
