import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { isMac, shortcutGroups } from "./shortcuts";
import { Button, IconButton } from "./ui";

/** One key, drawn as a keycap. */
const Cap = ({ k }: { k: string }) => (
  <kbd className="inline-grid place-items-center min-w-7 h-7 px-1.5 rounded-[6px] border border-line bg-paper text-[13px] font-semibold text-ink">{k}</kbd>
);

/** "Keyboard shortcuts": every key in the editor, and the collage's under "In a collage". Escape or Close shut it; focus goes back. */
export function ShortcutsSheet({ onClose, returnTo }: {
  onClose: () => void;
  /** Where focus goes back to: the photo menu's button when opened from its menu, which has gone by then. */
  returnTo?: HTMLElement | null;
}) {
  const groups = shortcutGroups(isMac());
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} onCloseAutoFocus={(e) => {
          if (!returnTo?.isConnected) return;
          e.preventDefault();
          returnTo.focus();
        }}
          className="fixed z-50 inset-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-[44rem] sm:max-h-[88dvh] overflow-y-auto rounded-sheet bg-panel p-4 sm:p-6 outline-none">
          <div className="flex items-center justify-between gap-2 mb-2">
            <Dialog.Title className="text-[19px] font-bold">Keyboard shortcuts</Dialog.Title>
            <Dialog.Close asChild><IconButton icon="close" label="Close" /></Dialog.Close>
          </div>
          <div className="sm:columns-2 gap-x-8">
            {groups.map((g) => (
              <section key={g.name} className="break-inside-avoid mb-5">
                <h3 className="text-sm font-semibold text-muted mb-1.5">{g.name}</h3>
                <dl className="space-y-2">
                  {g.rows.map((r) => (
                    <div key={r.what} className="flex items-center gap-3 text-sm">
                      <dt className="shrink-0 flex flex-wrap items-center gap-1 min-w-28">
                        {r.keys.map((combo, i) => (
                          <span key={i} className="flex items-center gap-1">
                            {i > 0 && <span className="text-muted text-xs">or</span>}
                            {combo.map((k) => <Cap key={k} k={k} />)}
                          </span>
                        ))}
                      </dt>
                      <dd>{r.what}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
          <div className="flex justify-end">
            <Dialog.Close asChild><Button>Close</Button></Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const HINT_SEEN = "studio.shortcutHint";

/** Only a touch screen, no mouse or trackpad: no keyboard tips there. */
export const touchOnly = () => window.matchMedia("(any-pointer: coarse)").matches && !window.matchMedia("(any-pointer: fine)").matches;

/** "Tip: press ? for keyboard shortcuts", once per device, never on touch-only devices. */
export function ShortcutHint() {
  const [shown, setShown] = useState(() => {
    try {
      return !touchOnly() && localStorage.getItem(HINT_SEEN) !== "1";
    } catch {
      return false;
    }
  });
  if (!shown) return null;
  const close = () => {
    setShown(false);
    try {
      localStorage.setItem(HINT_SEEN, "1");
    } catch {
      // Shown again next time
    }
  };
  return (
    <div className="flex items-center gap-2 px-3 lg:px-4 min-h-11 text-sm text-muted bg-panel border-t pointer-events-auto">
      <p className="flex-1">Tip: press <kbd className="font-semibold">?</kbd> for keyboard shortcuts</p>
      <IconButton icon="close" label="Hide this tip" onClick={close} />
    </div>
  );
}
