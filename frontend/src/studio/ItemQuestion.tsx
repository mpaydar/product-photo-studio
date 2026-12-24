import { useEffect, useRef, useState } from "react";
import { ProgressBar } from "./ProgressBar";
import { Button } from "./ui";
import type { Taps } from "./useTaps";

/** Keys right after the listing closed were meant for the listing. */
export const SETTLE_MS = 1000;

/** The first look at a new cutout. On a phone it's the whole sheet; on a computer a card above the looks. */
export function ItemQuestion({ card, canTap, onYes, onNo }: {
  card: boolean;
  /** The server can tap on this photo; otherwise No opens Erase. */
  canTap: boolean;
  /** `clicked`: the button itself, not Enter on it. */
  onYes: (clicked: boolean) => void;
  onNo: () => void;
}) {
  const yes = useRef<HTMLButtonElement>(null);
  const shown = useRef(Date.now());
  useEffect(() => {
    // Never taken from a field someone is typing in
    if (!document.activeElement?.closest("input, textarea, select, [contenteditable]")) yes.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section aria-labelledby="item-question" className={card ? "rounded-control border-2 border-accent p-4 mb-5 land:p-3 land:mb-3" : "px-4 pt-1 pb-3"}>
      <h2 id="item-question" className="text-[19px] font-bold">Is this your item?</h2>
      <p className="mt-1 text-sm text-muted">We removed the background. Check that nothing is missing or left over.</p>
      <div className="mt-3 flex flex-col gap-2">
        <button ref={yes} type="button" className="min-h-13 px-5 rounded-full font-semibold bg-accent text-accent-ink outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ring-accent ring-offset-panel"
          onClick={(e) => {
            const keyboard = e.detail === 0;
            if (keyboard && Date.now() - shown.current < SETTLE_MS) return;
            onYes(!keyboard);
          }}>Yes, looks right</button>
        <Button className="min-h-13" onClick={onNo}>{canTap ? "No, tap your item" : "No, fix it"}</Button>
      </div>
    </section>
  );
}

/** While the listing is open: said quietly, and the listing stays until the seller goes to look. */
export function RemovedLine({ onCheck }: { onCheck: () => void }) {
  return (
    <div role="status" className="shrink-0 flex items-center gap-1 px-4 min-h-11 text-sm bg-panel border-b">
      <span>Background removed ·</span>
      <button type="button" className="min-h-11 px-1 font-semibold text-accent rounded outline-none focus-visible:ring-2 ring-accent" onClick={onCheck}>Check it ›</button>
    </div>
  );
}

const line = "flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11";

/** After No: getting ready (it can take 18 s), then each part, then Keep. */
export function TapItemMessage({ taps, onExtra }: { taps: Taps; onExtra: () => void }) {
  const [since] = useState(Date.now);
  const [now, setNow] = useState(since);
  const ready = taps.prep === "ready";
  useEffect(() => {
    if (ready) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ready]);
  const small = "text-sm! shrink-0";
  const extra = <Button className={`${small} basis-full desk:basis-auto whitespace-normal!`} onClick={onExtra}>Only something extra? Tap it to remove</Button>;
  if (!ready) {
    const kept = taps.waiting.length;
    return (
      <div className={line}>
        <span className="flex-1 min-w-40 py-2">
          <span className="block font-semibold"><span role="status">Getting ready to tap…</span> <span aria-hidden className="font-normal tabular-nums text-muted">{Math.max(0, Math.round((now - since) / 1000))} s</span></span>
          <ProgressBar bar={{ kind: "moving" }} className="mt-1.5" />
          {kept > 0 && <span role="status" className="block mt-1 text-muted">{kept === 1 ? "Your tap is kept." : `Your ${kept} taps are kept.`}</span>}
        </span>
        <Button kind="quiet" className={small} onClick={taps.cancel}>Cancel</Button>
      </div>
    );
  }
  const note = taps.only ?? { kind: "only", parts: 0 };
  return (
    <div role="status" className={line}>
      <span className="mr-auto py-1.5 font-semibold">{note.parts === 0 ? "Tap your item." : `${note.parts} ${note.parts === 1 ? "part" : "parts"} chosen. Missing a part? Tap it too.`}</span>
      {note.parts > 0 && <Button kind="primary" className={small} onClick={() => void taps.confirm()}>{note.parts === 1 ? "Keep 1 part" : `Keep ${note.parts} parts`}</Button>}
      {note.more && <Button kind="quiet" className={small} onClick={() => void taps.step(1)}>More</Button>}
      {note.less && <Button kind="quiet" className={small} onClick={() => void taps.step(-1)}>Less</Button>}
      <Button kind="quiet" className={small} onClick={taps.cancel}>Cancel</Button>
      {note.parts === 0 && extra}
    </div>
  );
}
