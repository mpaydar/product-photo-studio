import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { Button } from "./ui";

/**
 * "Delete X and its listing draft?" as a dialog of our own, the same on the start screen, in the editor's menu and
 * in the draft's Delete now. Focus starts on Keep; Escape or a tap outside means Keep; focus stays inside.
 */
export function DeleteDialog({ name, kept, onDelete, onClose }: {
  name: string;
  /** "The collage that uses it keeps its own copy.", or empty. */
  kept: string;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content role="alertdialog" aria-describedby={undefined}
          // Escape closes only this dialog, never the sheet it was opened from
          onEscapeKeyDown={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLButtonElement>("[data-keep]")?.focus();
        }}
          className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md rounded-sheet bg-panel p-4 space-y-3 outline-none safe-bottom">
          <Dialog.Title className="text-base font-semibold">Delete {name} and its listing draft?</Dialog.Title>
          <p className="text-sm">This can't be undone.{kept}</p>
          <div className="flex gap-2 *:flex-1">
            <Button kind="primary" className="min-h-11 bg-warn! border-warn!" disabled={busy} onClick={() => {
              setBusy(true);
              onDelete();
            }}>Delete</Button>
            <Button data-keep className="min-h-11" onClick={onClose}>Keep</Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
