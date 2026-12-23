import * as Dialog from "@radix-ui/react-dialog";
import { UNDO_MS } from "./photos";
import { Button } from "./ui";

/**
 * Deleting every photo at once asks first (the user's rule, via the supervisor: anything that deletes all photos
 * asks). One or some photos delete at once with Undo. Focus starts on Keep; Escape or a tap outside means Keep.
 */
export function DeleteAllDialog({ count, onDelete, onClose }: { count: number; onDelete: () => void; onClose: () => void }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content role="alertdialog" aria-describedby="delete-all-undo" onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>("[data-keep]")?.focus(); }}
          className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-[26rem] rounded-sheet bg-panel p-5 outline-none">
          <Dialog.Title className="text-[19px] font-bold">Delete all {count} photos?</Dialog.Title>
          <p id="delete-all-undo" className="mt-1 text-muted">You can undo for {Math.round(UNDO_MS / 1000)} seconds.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Dialog.Close asChild><Button data-keep className="min-h-11">Keep</Button></Dialog.Close>
            <Button className="min-h-11 text-warn" onClick={onDelete}>Delete</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
