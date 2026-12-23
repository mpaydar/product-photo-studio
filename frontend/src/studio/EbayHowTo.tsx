import * as Dialog from "@radix-ui/react-dialog";
import { useEffect } from "react";
import { Button } from "./ui";

const SEEN = "studio.ebayHowTo";

/** Shown by itself once, after the first save to a folder; then only behind its link. */
export function howToSeen(): boolean {
  try {
    return localStorage.getItem(SEEN) === "seen";
  } catch {
    return true;
  }
}

/** Step 2 names the seller's own first folder ("01-dell-latitude-e6430"), never someone else's item. */
export const howToFolderStep = (folder?: string) => (folder ? `Open the item's folder, for example ${folder}.` : "Open the item's folder.");

/** "Add your photos on eBay": the four steps from a saved folder to a listing. */
export function EbayHowTo({ onClose, folder }: { onClose: () => void; folder?: string }) {
  useEffect(() => {
    try {
      localStorage.setItem(SEEN, "seen");
    } catch {
      // Storage off: it may show again after the next folder save
    }
  }, []);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined}
          className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md rounded-sheet bg-panel p-5 space-y-3 outline-none">
          <Dialog.Title className="text-[19px] font-bold">Add your photos on eBay</Dialog.Title>
          <ol className="list-decimal pl-5 space-y-2 text-[15px]">
            <li>On eBay's listing page, choose Upload from computer.</li>
            <li>{howToFolderStep(folder)}</li>
            <li>Select all the photos (Ctrl+A, or ⌘A on a Mac), then Open.</li>
            <li>Check that the main photo (number 01) is first. You can drag photos into order on eBay.</li>
          </ol>
          <p className="text-sm text-muted">
            eBay takes up to 24 photos per listing.{" "}
            <a className="underline underline-offset-2 inline-block py-2 rounded outline-none focus-visible:ring-2 ring-accent" target="_blank" rel="noopener" href="https://www.ebay.com/help/selling/listings/adding-pictures-listings?id=4148">From eBay Help</a>
          </p>
          <Dialog.Close asChild>
            <Button kind="primary" className="w-full min-h-11">Got it</Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
