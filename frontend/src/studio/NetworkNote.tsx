import { useEffect, useState, useSyncExternalStore } from "react";
import { useConnection } from "../lib/connection";
import { useSaves, worstSave } from "./saves";

/** A save usually takes under a second: only a slower one is worth a word. */
const SLOW_SAVE_MS = 1500;

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};
/** Screens that fill the window under a header of their own. */
const FULL = /^#\/(photo|collage|item)\//;

/**
 * No connection, or work that isn't on the server yet. Just under the header of a screen that fills the window; a bar
 * with its own room above the start screen.
 */
export function NetworkNote() {
  const down = useConnection((s) => s.down);
  const save = useSaves((s) => worstSave(s.saves));
  const full = useSyncExternalStore(subscribe, () => FULL.test(window.location.hash));
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (save !== "saving") return;
    const timer = setTimeout(() => setSlow(true), SLOW_SAVE_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [save]);

  const connection = down === "offline" ? "You're offline." : down ? "Can't reach the server. Trying again…" : undefined;
  const saving = save === "unsaved" ? "Not saved yet" : save === "saving" && slow ? "Saving…" : undefined;
  const text = connection ? (save ? `${connection} Not saved yet.` : connection) : saving;
  if (!full) {
    return (
      <div role="status" className="sticky top-0 z-50">
        {text && text !== "Saving…" && <p className="safe-top bg-toast text-ink border-b text-sm font-semibold text-center"><span className="block px-4 py-2">{text}</span></p>}
      </div>
    );
  }
  return (
    // Never in the way of a tap, and on phones below the row with Compare and Undo; the region stays so screen readers hear each change
    <div role="status" className="fixed inset-x-0 top-0 z-50 safe-top pointer-events-none">
      {text && (
        <p className={`mx-auto land:mt-14 w-fit max-w-[calc(100vw-2rem)] rounded-full bg-toast text-ink shadow-float text-sm font-semibold text-center ${text === "Saving…" ? "mt-16 px-3 py-1" : "mt-29 sm:mt-16 px-4 py-2"}`}>{text}</p>
      )}
    </div>
  );
}
