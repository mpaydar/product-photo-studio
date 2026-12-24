import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./ui";
import type { ScreenNote } from "./useTextRead";

const line = "flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11";
const small = "text-sm! shrink-0 px-3!";

/**
 * UX Items §4: what's on a lit screen. Retake first, as the best fix. Never folds behind the notes chip
 * (data-keep): it's about privacy.
 */
export function ScreenTextNote({ note, compact = false, wait, onRetake, onBlur, onKeep, onCancel }: { note: ScreenNote; compact?: boolean; wait?: string; onRetake: () => void; onBlur: () => void; onKeep: () => void; onCancel?: () => void }) {
  const [looked, setLooked] = useState(false);
  const full = useRef<HTMLDivElement>(null);
  // Its full height, for the editor to tell whether it fits; kept while compact, so that form never undoes itself
  const fullHeight = useRef(0);
  useLayoutEffect(() => {
    if (full.current) {
      fullHeight.current = full.current.offsetHeight;
      full.current.dataset.fullHeight = String(fullHeight.current);
    }
  });
  switch (note.kind) {
    case "ask":
      // Too tall for the photo to keep 60%: one line, and Look now opens it whole
      if (compact && !looked) {
        return (
          <div data-keep data-full-height={fullHeight.current || undefined} role="status" className={line}>
            <span className="mr-auto py-1.5 font-semibold truncate">Buyers can read what's on the screen.</span>
            <Button className={small} aria-label="Look now: what's on the screen" onClick={() => setLooked(true)}>Look now</Button>
          </div>
        );
      }
      return (
        <div ref={full} data-keep role="status" className={line}>
          <span className="mr-auto py-1.5"><span className="font-semibold">Buyers can read what's on the screen.</span> eBay doesn't allow personal information in photos.</span>
          <Button kind="primary" className={small} onClick={onRetake}>Retake</Button>
          <Button className={small} onClick={onBlur}>Blur the text</Button>
          <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onKeep}>Keep as is</Button>
        </div>
      );
    case "blurring":
      return <ReadingNote what="Finding the text on the screen" wait={wait} onCancel={onCancel} />;
    case "nothing":
    case "failed":
      return (
        <div data-keep role="status" className={line}>
          <span className="mr-auto py-1.5">{note.kind === "nothing" ? "No text found to blur on the screen. Retake with a plain screen, to be sure." : "The screen couldn't be checked just now. Retake with a plain screen, to be sure."}</span>
          <Button className={small} onClick={onRetake}>Retake</Button>
          <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onKeep}>Got it</Button>
        </div>
      );
  }
}

/**
 * A read the seller asked for, under way: how long the server expects, and Cancel (nothing is covered then).
 * The time updates by itself, so it's announced once, not every second.
 */
export function ReadingNote({ what, wait, onCancel }: { what: string; wait?: string; onCancel?: () => void }) {
  return (
    <div data-keep className={line}>
      <span role="status" className="mr-auto py-1.5 text-muted">{what}…</span>
      {wait && <span aria-hidden className="py-1.5 text-muted tabular-nums">{wait}</span>}
      {onCancel && <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onCancel}>Cancel</Button>}
    </div>
  );
}

/** "Serial covered · Show": showing it again asks once, since eBay doesn't allow it. */
export function CoveredChip({ text, onShow }: { text: string; onShow: () => void }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <div data-keep role="alertdialog" aria-label="Show what's covered?" className={line}>
        <span className="mr-auto py-1.5"><span className="font-semibold">Show it?</span> eBay doesn't allow personal information in photos, and buyers rarely need it.</span>
        <Button kind="primary" className={small} onClick={() => setAsking(false)}>Keep covered</Button>
        <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={() => { setAsking(false); onShow(); }}>Show it</Button>
      </div>
    );
  }
  return (
    <div data-keep role="status" className={line}>
      <span className="mr-auto py-1.5 font-semibold">{text}</span>
      <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={() => setAsking(true)}>Show</Button>
    </div>
  );
}

/** UX Items §4.1: a label was found but couldn't be read, so it wasn't checked. Look now zooms to it. */
export function LabelNote({ onLook, onDone }: { onLook: () => void; onDone: () => void }) {
  return (
    <div data-keep role="status" className={line}>
      <span className="mr-auto py-1.5"><span className="font-semibold">Label photo: we couldn't check it for serials.</span> Look before you post.</span>
      <Button className={small} onClick={onLook}>Look now</Button>
      <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onDone}>Got it</Button>
    </div>
  );
}

/** A serial number cover that was put on is gone (an Undo, or lost): said in warning colour until it's back or shown on purpose. */
export function MissingCoverNote({ onCover }: { onCover: () => void }) {
  return (
    <div data-keep role="alert" data-missing-cover className={line}>
      <span className="mr-auto py-1.5 font-semibold text-warn">A hidden serial number was shown again by Undo.</span>
      <Button kind="primary" className={small} onClick={onCover}>Hide it again</Button>
    </div>
  );
}
