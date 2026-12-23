import { useEffect, useState, useSyncExternalStore } from "react";
import { useMedia, WIDE } from "../lib/screen";

/** eBay's picture policy (id=4370), checked by Market research [S]. */
export const EBAY_SIZE_TIP =
  "eBay needs photos at least 500 px on the longest side and recommends about 1600 px. Ours are saved at 1600 px, sharp when buyers zoom. Up to 24 photos per listing.";

const SEEN = "studio.ebaySizeTip";

const seen = () => {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false;
  }
};

// Whether the card is showing, for the phone sheet: its readiness row waits until "Got it", so neither is cut off
let showing = false;
const watchers = new Set<() => void>();
const setShowing = (now: boolean) => {
  showing = now;
  for (const watcher of watchers) watcher();
};
export const useEbayTipShowing = () =>
  useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    () => showing,
  );

/** Once per device, the first time eBay is chosen; after "Got it" only an ⓘ that opens the same words. */
export function EbaySizeTip() {
  const [open, setOpen] = useState(() => !seen());
  // Phones: the first sentence and More, so the sheet never cuts the card mid-sentence (UX, Spotlight step 3)
  const wide = useMedia(WIDE);
  const [whole, setWhole] = useState(false);
  const first = EBAY_SIZE_TIP.slice(0, EBAY_SIZE_TIP.indexOf(". ") + 1);
  useEffect(() => {
    setShowing(open);
    return () => setShowing(false);
  }, [open]);
  const close = () => {
    setOpen(false);
    try {
      localStorage.setItem(SEEN, "1");
    } catch {
      // Shown again next time, which costs nothing
    }
  };
  if (!open) {
    return (
      <button type="button" aria-label="eBay photo sizes" title="eBay photo sizes" onClick={() => setOpen(true)}
        className="grid place-items-center size-11 rounded-control text-muted outline-none focus-visible:ring-2 ring-accent">
        <span aria-hidden className="grid place-items-center size-5 rounded-full border border-current text-[13px] font-semibold leading-none">i</span>
      </button>
    );
  }
  return (
    <div role="note" className="flex items-start gap-2 rounded-control note-card px-3 py-2 text-sm">
      <p className="flex-1 py-1.5">
        {wide || whole ? EBAY_SIZE_TIP : first}
        {!wide && !whole && <> <button type="button" className="inline-flex items-center justify-center min-h-11 min-w-11 -my-3 font-semibold underline underline-offset-2 text-accent rounded outline-none focus-visible:ring-2 ring-accent" onClick={() => setWhole(true)}>More</button></>}
      </p>
      <button type="button" className="min-h-11 px-1 font-semibold shrink-0 text-accent rounded outline-none focus-visible:ring-2 ring-accent" onClick={close}>Got it</button>
    </div>
  );
}
