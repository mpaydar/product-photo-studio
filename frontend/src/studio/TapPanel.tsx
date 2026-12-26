import { useState, type ReactNode } from "react";
import { checkMessage } from "./tap";
import { MARK_COLOURS } from "./tapMarks";
import { Button, Chip, IconButton } from "./ui";
import type { Edge } from "./useEdge";
import type { TapNote, Taps } from "./useTaps";
import type { EdgeOffer } from "./edge";

export type FixMode = "tap" | "edge" | "erase" | "restore";

/** The top of Fix cutout: Tap opens first, Erase and Bring back are the brush. */
export function FixModes({ mode, onMode, taps, edge }: { mode: FixMode; onMode: (mode: FixMode) => void; taps: Taps; edge?: Edge }) {
  const ready = taps.prep === "ready";
  // Start over is rare: behind ⋯, so a short phone keeps the help line whole (UX, Spotlight step 3)
  const [more, setMore] = useState(false);
  return (
    <div className="space-y-3">
      {/* Big to small: whole parts, edges, pixels. Bring back is the long one: a wider column keeps it on one line, chosen or not */}
      <div role="group" aria-label="How to fix the cutout" className={`grid ${edge ? "grid-cols-[2fr_2fr_2fr_3fr]" : "grid-cols-[2fr_2fr_3fr]"} gap-2 *:px-1! *:whitespace-nowrap`}>
        <Chip active={mode === "tap"} onClick={() => onMode("tap")}>Tap</Chip>
        {edge && <Chip active={mode === "edge"} onClick={() => onMode("edge")}>Edge</Chip>}
        <Chip active={mode === "erase"} onClick={() => onMode("erase")}>Erase</Chip>
        <Chip active={mode === "restore"} onClick={() => onMode("restore")}>Bring back</Chip>
      </div>
      {mode === "tap" && (
        <>
          {taps.prep === "failed" ? (
            <p className="text-sm text-muted">Tapping isn't available for this photo. Erase and Bring back still work.</p>
          ) : !ready ? (
            <p className="text-sm">
              <span className="font-semibold">Getting ready to tap…</span>
              <span className="text-muted"> You can tap already, or use Erase and Bring back.</span>
            </p>
          ) : null}
          <div className="flex items-center gap-1">
            <p className="flex-1 text-sm text-muted">Tap something to remove or bring it back. We'll ask first.</p>
            {!taps.startingOver && (
              <button type="button" aria-label="More ways to fix" title="More ways to fix" aria-expanded={more} onClick={() => setMore(!more)}
                className="grid place-items-center size-11 shrink-0 rounded-full text-xl leading-none outline-none focus-visible:ring-2 ring-accent">
                <span aria-hidden>⋯</span>
              </button>
            )}
          </div>
          {more && !taps.startingOver && (
            <Button className="w-full" onClick={() => { setMore(false); taps.startOver(); }}>Start over: tap my item's parts</Button>
          )}
        </>
      )}
    </div>
  );
}

/** Edge: the band's size and Refine now (UX edge brush §3, §5). */
export function EdgeControls({ edge }: { edge: Edge }) {
  const waiting = edge.bands.length > 0;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Paint along an unclear edge. We'll find the line inside your stroke.</p>
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold mr-1">Size</span>
        <div role="group" aria-label="Band size" className="flex gap-2">
          {(["S", "M", "L"] as const).map((s) => <Chip key={s} className="min-w-11" active={edge.size === s} onClick={() => edge.setSize(s)}>{s}</Chip>)}
        </div>
        {waiting && <Button kind="primary" className="ml-auto text-sm!" onClick={edge.refineNow}>Refine now</Button>}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold mr-1">Backdrop</span>
        <div role="group" aria-label="Backdrop" className="flex gap-2">
          {([["light", "Light"], ["dark", "Dark"], ["photo", "Photo"]] as const).map(([b, label]) => <Chip key={b} active={edge.backdrop === b} onClick={() => edge.setBackdrop(b)}>{label}</Chip>)}
        </div>
      </div>
      <p className="text-sm text-muted">Zoom in for thin edges.</p>
    </div>
  );
}

/** What Edge is doing, in the editor's one message place. Polite: heard once per change. */
export function EdgeMessage({ edge, onUndo, onMode }: { edge: Edge; onUndo: () => void; onMode: (mode: FixMode) => void }) {
  const p = edge.phase;
  const small = "text-sm! shrink-0";
  switch (p.kind) {
    case "idle":
      return null;
    case "prefilled":
      return (
        <Line>
          <Text>{p.count > 1 ? `These edges blend into the background (${p.at + 1} of ${p.count}).` : "This edge blends into the background."}</Text>
          {p.count > 1 && <Button className={small} onClick={edge.nextStretch}>Next stretch</Button>}
          <Button kind="primary" className={small} onClick={edge.refineNow}>{p.count > 1 ? "Refine these edges" : "Refine this edge"}</Button>
          <Button kind="quiet" className={small} onClick={edge.clear}>Clear</Button>
        </Line>
      );
    case "waiting":
      return <Line><Text>Refining in a moment…</Text><Button kind="quiet" className={small} onClick={edge.refineNow}>Refine now</Button></Line>;
    case "running":
      return <Line><Text>{p.ahead > 0 ? `Waiting for ${p.ahead} ${p.ahead === 1 ? "photo" : "photos"} first…` : `Refining… about ${edge.estimate} s`}</Text></Line>;
    case "result":
      return (
        <Line>
          <Text>{p.text}</Text>
          {p.undo && <Button kind="quiet" className={small} onClick={() => { edge.dismiss(); onUndo(); }}>Undo</Button>}
          {p.grey && <Button kind="quiet" className={small} onClick={() => { edge.dismiss(); onMode("restore"); }}>Bring back</Button>}
          <IconButton icon="close" label="Close" className="-mr-2" onClick={edge.dismiss} />
        </Line>
      );
    case "problem":
      return <Line alert><Text>{p.text}</Text><Button kind="quiet" className={small} onClick={edge.refineNow}>Try again</Button></Line>;
  }
}

const line = "flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t";

function Line({ children, alert = false, legend }: { children: ReactNode; alert?: boolean; legend?: ReactNode }) {
  return (
    <div role={alert ? "alert" : "status"} className={`${line} min-h-11`}>
      {children}
      {legend && <span className="basis-full pb-1 text-muted">{legend}</span>}
    </div>
  );
}

/** What the colours on the photo mean, in the colours themselves. */
const swatch = "inline-block size-3 rounded-sm align-[-1px] mr-1.5";
const Blue = () => <span aria-hidden className={swatch} style={{ background: MARK_COLOURS.keep }} />;
const Red = () => <span aria-hidden className={swatch} style={{ background: MARK_COLOURS.remove }} />;

/** Short messages keep their buttons beside them; long ones put the buttons on the next line. */
const Text = ({ children }: { children: ReactNode }) => <span className="mr-auto py-1.5 font-semibold">{children}</span>;

/** What a tap did or needs, with its buttons. In the editor's one message place, above the panel. */
export function TapMessage({ taps, onUseErase, onBringBack, onPaintEdge }: { taps: Taps; onUseErase: () => void; onBringBack: () => void; onPaintEdge?: () => void }) {
  const note: TapNote | null = taps.note;
  if (!note) return null;
  const small = "text-sm! shrink-0";
  switch (note.kind) {
    case "preparing":
      return <Line><Text>{note.slow ? "Still getting ready…" : "Getting ready. Your tap comes first."}</Text></Line>;
    case "ready":
      return <Line><Text>Ready to tap.</Text><Close taps={taps} /></Line>;
    case "failed":
      return <Line><Text>Tapping isn't available for this photo. Erase and Bring back still work.</Text><Button kind="quiet" className={small} onClick={onUseErase}>Use Erase</Button></Line>;
    case "finding":
      return <Line><Text>{note.slow ? "Still looking…" : "Finding the object…"}</Text></Line>;
    case "removed":
      return (
        <Line>
          <Text>Removed.</Text>
          {note.more && <Button kind="primary" className={small} onClick={() => void taps.step(1)}>More</Button>}
          <Button kind="quiet" className={small} onClick={taps.undoLast}>Undo</Button>
          {note.less && <Button kind="quiet" className={small} onClick={() => void taps.step(-1)}>Less</Button>}
        </Line>
      );
    case "added":
      return (
        <Line>
          <Text>Brought back.</Text>
          <Button kind="quiet" className={small} onClick={taps.undoLast}>Undo</Button>
          {note.less && <Button kind="quiet" className={small} onClick={() => void taps.step(-1)}>Less</Button>}
        </Line>
      );
    case "nothing-added":
      return (
        <Line>
          <Text>Nothing to add here with a tap. <span className="font-normal text-muted">Use Bring back to paint it in.</span></Text>
          <Button className={small} onClick={() => { taps.dismissNote(); onBringBack(); }}>Bring back</Button>
          <Close taps={taps} />
        </Line>
      );
    case "ask-add":
      // The area found often covers the whole item; the server adds only what's missing at each tap. "Missing": a tap on
      // blue where the item already shows asks to remove it instead. Two lines at 375 px
      return (
        <Line legend={<><Blue />Blue is what the tap found. Only the missing part you tapped is added. Tap another to add it too.</>}>
          <Text>{note.parts > 1 ? `Add ${note.parts} parts?` : "Add this?"}</Text>
          <Button kind="primary" className={small} onClick={() => void taps.confirm()}>Add</Button>
          {note.more && <Button kind="quiet" className={small} onClick={() => void taps.step(1)}>More</Button>}
          {note.less && <Button kind="quiet" className={small} onClick={() => void taps.step(-1)}>Less</Button>}
          <Button kind="quiet" className={small} onClick={taps.cancel}>Cancel</Button>
        </Line>
      );
    case "ask-remove":
      return (
        <Line legend={<><Red />Red will be removed. Tap more to add to it.</>}>
          <Text>{note.parts > 1 ? `Remove ${note.parts} parts?` : "Remove this?"}</Text>
          <Button kind="primary" className={small} onClick={() => void taps.confirm()}>Remove</Button>
          {note.more && <Button kind="quiet" className={small} onClick={() => void taps.step(1)}>More</Button>}
          {note.less && <Button kind="quiet" className={small} onClick={() => void taps.step(-1)}>Less</Button>}
          <Button kind="quiet" className={small} onClick={taps.cancel}>Cancel</Button>
        </Line>
      );
    case "part-of-item":
      return (
        <Line>
          <Text>That's part of your item. <span className="font-normal text-muted">To clean a small spot, use Erase.</span></Text>
          <Button kind="quiet" className={small} onClick={onUseErase}>Use Erase</Button>
          <Close taps={taps} />
        </Line>
      );
    case "ask-most":
      return (
        <Line legend={<><Red />Red will be removed.</>}>
          <Text>This is most of your picture. Remove it?</Text>
          <Button className={small} onClick={() => void taps.confirm()}>Remove</Button>
          <Button kind="quiet" className={small} onClick={taps.cancel}>Cancel</Button>
        </Line>
      );
    case "ask-erase":
      return (
        <Line legend={<><Red />Red will be removed.</>}>
          <Text>{note.things > 1 ? `Remove the ${note.things} things?` : "Remove it?"}</Text>
          <Button kind="primary" className={small} onClick={() => void taps.confirm()}>Remove</Button>
          <Button kind="quiet" className={small} onClick={taps.cancel}>Cancel</Button>
        </Line>
      );
    case "only":
      return (
        <Line>
          <Text>{note.parts === 0 ? "Tap each part of your item, such as the screen, then the stand. One tap often picks only a part." : `${note.parts} ${note.parts === 1 ? "part" : "parts"} chosen. Tap more parts, or tap a part again to take it out.`}</Text>
          {note.parts > 0 && <Button kind="primary" className={small} onClick={() => void taps.confirm()}>{note.parts === 1 ? "Keep 1 part" : `Keep ${note.parts} parts`}</Button>}
          {note.more && <Button kind="quiet" className={small} onClick={() => void taps.step(1)}>More</Button>}
          {note.less && <Button kind="quiet" className={small} onClick={() => void taps.step(-1)}>Less</Button>}
          <Button kind="quiet" className={small} onClick={taps.cancel}>Cancel</Button>
        </Line>
      );
    case "erasing":
      return <Line><Text>{note.total > 1 ? `Removing ${note.done + 1} of ${note.total}…` : "Removing…"}</Text></Line>;
    case "erased": {
      const list = (names: string[]) => names.join(" and ");
      const said = [
        note.removed.length > 0 && `Removed ${list(note.removed)}.`,
        note.skipped.length > 0 && `Couldn't find the edge of ${list(note.skipped)}. Try Erase.`,
      ].filter(Boolean).join(" ");
      return (
        <Line>
          <Text>{said.charAt(0).toUpperCase() + said.slice(1)}</Text>
          {note.removed.length > 0 && <Button kind="quiet" className={small} onClick={taps.undoLast}>Undo</Button>}
          {note.skipped.length > 0 && <Button className={small} onClick={onUseErase}>Use Erase</Button>}
          {note.removed.length === 0 && <Close taps={taps} />}
        </Line>
      );
    }
    case "tap-closer":
      return <Line><Text>Tap closer to the thing to remove.</Text><Close taps={taps} /></Line>;
    case "thin":
      return <Line><Text>Thin things like cables are easier to remove with the brush.</Text><Button className={small} onClick={onUseErase}>Use Erase</Button><Close taps={taps} /></Line>;
    case "nothing":
      return (
        <Line>
          <Text>{onPaintEdge ? "Couldn't find an edge there." : "Couldn't find an edge there. Try Erase or Bring back."}</Text>
          {/* A thin, unclear rim is what Edge is for (UX edge brush §3) */}
          {onPaintEdge && <Button className={small} onClick={() => { taps.dismissNote(); onPaintEdge(); }}>Paint the edge</Button>}
          <Close taps={taps} />
        </Line>
      );
    case "busy":
      return <Line><Text>Available when the current photo is done.</Text><Close taps={taps} /></Line>;
    case "offline":
      return <Line alert><Text>Connection lost. Tap again when you're back online.</Text><Close taps={taps} /></Line>;
    case "problem":
      return <Line alert><Text>{note.message}</Text>{note.again && <Button kind="quiet" className={small} onClick={note.again}>Try again</Button>}<Close taps={taps} /></Line>;
  }
}

const Close = ({ taps }: { taps: Taps }) => <IconButton icon="close" label="Close message" className="-mr-2" onClick={taps.dismissNote} />;

/** Beside the gap a removed thing left in the item. Calm: panel colours, nothing is wrong. */
export function CoveredNote({ taps, onRetake, inline = false }: { taps: Taps; onRetake: () => void; inline?: boolean }) {
  if (!taps.covered) return null;
  return (
    <div role="status" className={`bg-panel text-ink text-sm pointer-events-auto rise-in ${inline ? "w-full border-t px-3 py-2.5" : "w-full rounded-control shadow-sheet border p-3"}`}>
      <p>Something was in front of or attached to the item here. If it can be moved, move it and retake the photo for the most honest listing.</p>
      <div className="flex gap-2 mt-2">
        <Button className="text-sm!" onClick={taps.dismissCovered}>Got it</Button>
        <Button kind="quiet" className="text-sm!" onClick={() => {
          taps.dismissCovered();
          onRetake();
        }}>Retake photo</Button>
      </div>
    </div>
  );
}

/** "Is this your item?" A light line, never a pop-up; ignoring it changes nothing. */
export function ConfirmLine({ taps, onTapItem }: { taps: Taps; onTapItem: () => void }) {
  if (taps.checking) return <div role="status" className={`${line} min-h-11`}><span className="py-1.5 text-muted">Checking around your item…</span></div>;
  if (!taps.confirming) return null;
  return (
    <div className={`${line} min-h-11`}>
      <span className="mr-auto py-1.5"><span className="font-semibold">Is this your item?</span> <span className="text-muted hidden sm:inline">Check the edges, and we'll check what's around it.</span></span>
      <Button className="text-sm! shrink-0 px-3!" onClick={() => taps.confirmItem()}>Yes</Button>
      <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onTapItem}>Tap your item</Button>
      <IconButton icon="close" label="Skip the check" className="-mr-2" onClick={taps.skipConfirm} />
    </div>
  );
}

/** Up to two things near the item, once per photo. Never blocks saving. */
export function CheckCard({ taps, item, onRetake, onErase }: { taps: Taps; item?: string; onRetake: () => void; onErase: () => void }) {
  if (!taps.checks?.length) return null;
  return (
    <div role="status" className="px-3 lg:px-4 py-3 w-full bg-panel border-t pointer-events-auto rise-in">
      <p className="font-semibold text-base">{checkMessage(taps.checks, item)}</p>
      <div className="flex flex-wrap items-center gap-2 mt-2">
        <Button className="text-sm!" onClick={() => {
          taps.closeCard();
          onRetake();
        }}>Retake</Button>
        <Button kind="primary" className="text-sm!" onClick={onErase}>Tap to erase</Button>
        <Button kind="quiet" className="text-sm! text-accent!" onClick={taps.closeCard}>Keep as is</Button>
      </div>
    </div>
  );
}

/**
 * After a cutout whose outline the server flagged (UX smart camera §9.3): Check the edges (or Fix the rim), a
 * low-key retake on phones, Keep as is. Once per cutout.
 */
export function EdgeCheckLine({ offer, onCheck, onRetake, onKeep }: { offer: EdgeOffer; onCheck: () => void; onRetake: () => void; onKeep: () => void }) {
  return (
    <div className={`${line} min-h-11`}>
      <span className="mr-auto py-1.5 font-semibold">{offer.text}</span>
      <Button kind="primary" className="text-sm! shrink-0 px-3!" onClick={onCheck}>{offer.rim ? "Fix the rim" : "Check the edges"}</Button>
      {offer.retake && <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onRetake}>{offer.retake}</Button>}
      <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onKeep}>Keep as is</Button>
      {offer.tip && <span className="basis-full pb-1 text-muted">{offer.tip}</span>}
    </div>
  );
}

/** After a few strokes along the outline with Erase or Bring back (UX edge brush §5). */
export function EdgeNudge({ onTry, onNo }: { onTry: () => void; onNo: () => void }) {
  return (
    <div role="status" className={`${line} min-h-11`}>
      <span className="mr-auto py-1.5"><span className="font-semibold">Fixing an edge?</span> Try Edge: paint along it and we'll find the line.</span>
      <Button className="text-sm! shrink-0 px-3!" onClick={onTry}>Try Edge</Button>
      <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onNo}>No thanks</Button>
    </div>
  );
}
