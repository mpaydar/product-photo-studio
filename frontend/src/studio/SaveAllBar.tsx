import { useEffect, useRef, useState } from "react";
import { leftOutNote } from "./saveAll";
import { download, hasDraft, prepareSaveAll, sharesFiles, zipOf, type SaveAllResult, type SaveAllTarget } from "./saveAllRun";
import type { StudioPhoto } from "./photos";
import { Button } from "./ui";

type Step =
  | { kind: "idle"; note?: string }
  | { kind: "preparing"; done: number; total: number }
  | { kind: "share"; result: SaveAllResult };

/**
 * Home's bar in select mode: Save all, Delete and Make a collage. Phones share the photos themselves;
 * computers download one ZIP, with the listing texts when ticked. Built in this browser from what the app has.
 */
export function SaveAllBar({ chosen, collage, onDelete, onHeight }: {
  chosen: StudioPhoto[];
  collage?: { label: string; onClick: () => void };
  onDelete: () => void;
  /** The bar's height, so the page can leave room for it below the photos. */
  onHeight: (height: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const observer = new ResizeObserver(() => onHeight(element.offsetHeight));
    observer.observe(element);
    return () => {
      observer.disconnect();
      onHeight(0);
    };
  }, [onHeight]);
  const drafts = chosen.some(hasDraft);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [withText, setWithText] = useState(true);
  const phone = useRef(window.matchMedia("(pointer: coarse)").matches).current;
  const stop = useRef<AbortController>(undefined);
  useEffect(() => () => stop.current?.abort(), []);

  const saveAll = async (target: SaveAllTarget) => {
    const controller = new AbortController();
    stop.current = controller;
    try {
      const result = await prepareSaveAll(chosen, {
        target,
        withText: withText && drafts && !phone,
        signal: controller.signal,
        onProgress: (done, total) => setStep({ kind: "preparing", done, total }),
      });
      if (result.files.length === 0) {
        setStep({ kind: "idle", note: "These photos are still processing. Try again in a moment." });
        return;
      }
      // Sharing needs a fresh tap, so the phone asks once more when the files are ready
      if (sharesFiles(result.files)) {
        setStep({ kind: "share", result });
        return;
      }
      // The selection stays, so the other marketplace is one more tap
      download(await zipOf(result));
      setStep({ kind: "idle", note: leftOutNote(result.leftOut, true) });
    } catch (err) {
      setStep({ kind: "idle", note: err instanceof DOMException && err.name === "AbortError" ? undefined : "Couldn't prepare the photos. Please try again." });
    }
  };
  const share = async (result: SaveAllResult) => {
    try {
      await navigator.share({ files: result.files });
      setStep({ kind: "idle", note: leftOutNote(result.leftOut, false) });
    } catch (err) {
      // Closing the share sheet isn't a problem; anything else falls back to the ZIP
      if (err instanceof DOMException && err.name === "AbortError") setStep({ kind: "idle" });
      else {
        download(await zipOf(result));
        setStep({ kind: "idle", note: leftOutNote(result.leftOut, true) });
      }
    }
  };

  const none = chosen.length === 0;
  return (
    <div ref={bar} role="region" aria-label="Selected photos"
      className="fixed z-30 inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto max-w-3xl rounded-sheet bg-panel shadow-float border p-3 space-y-2">
      {step.kind === "preparing" ? (
        <div className="flex items-center gap-3">
          <p role="status" className="flex-1 text-sm">Preparing {step.total} photo{step.total === 1 ? "" : "s"}… {step.done} of {step.total}</p>
          <Button className="min-h-11" onClick={() => { stop.current?.abort(); setStep({ kind: "idle" }); }}>Cancel</Button>
        </div>
      ) : step.kind === "share" ? (
        <div className="flex items-center gap-3">
          <p role="status" className="flex-1 text-sm">{step.result.files.length} photo{step.result.files.length === 1 ? " is" : "s are"} ready.</p>
          <Button kind="primary" icon="share" className="min-h-11" onClick={() => void share(step.result)}>Save {step.result.files.length} to Photos</Button>
        </div>
      ) : (
        <>
          {step.note && <p role="status" className="text-sm text-muted">{step.note}</p>}
          <div className="flex flex-wrap items-center gap-2 *:whitespace-nowrap max-sm:*:flex-1">
            <Button kind="primary" className="min-h-11" disabled={none} onClick={() => void saveAll("ebay")}>Save all for eBay</Button>
            <Button className="min-h-11" disabled={none} onClick={() => void saveAll("facebook")}>Save all for Facebook</Button>
            <Button className="min-h-11 text-warn" disabled={none} onClick={onDelete}>Delete</Button>
            {collage && <Button className="min-h-11" onClick={collage.onClick}>{collage.label}</Button>}
            {!phone && (
              <label className={`ml-auto flex min-h-11 items-center gap-2 text-sm ${drafts ? "cursor-pointer" : "text-muted"}`}>
                <input type="checkbox" className="size-5 accent-accent" disabled={!drafts} checked={withText && drafts} onChange={(e) => setWithText(e.target.checked)} />
                {drafts ? "Include listing text" : "No listing texts yet"}
              </label>
            )}
          </div>
        </>
      )}
    </div>
  );
}
