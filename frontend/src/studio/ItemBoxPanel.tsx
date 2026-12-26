import { overAnyTool, type BoxNoteKind } from "./itemBoxServer";
import { Button, IconButton } from "./ui";

/** Choosing the box around the item, under Fix cutout. Nothing is sent until "Use this box". */
export function ItemBoxPanel({ had, changed, working, problem, onUse, onWhole, onCancel }: {
  /** The photo has a box already. */
  had: boolean;
  /** The box isn't the one the cutout was made with. */
  changed: boolean;
  /** The server is making the cutout. */
  working: boolean;
  problem?: string;
  onUse: () => void;
  onWhole: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Put the box around your item. Other things outside it are left out. Your full photo is kept.</p>
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" disabled={working || !changed} onClick={onUse}>Use this box</Button>
        {had && <Button disabled={working} onClick={onWhole}>Use the whole photo</Button>}
        <Button kind="quiet" disabled={working} onClick={onCancel}>Cancel</Button>
      </div>
      {working && <p role="status" className="text-sm text-muted">Updating the cutout…</p>}
      {problem && <p role="alert" className="text-sm text-warn">{problem}</p>}
    </div>
  );
}

const SAYS: Record<BoxNoteKind, string> = {
  failed: "We couldn't use the box this time. Your photo is fine.",
  "not-removed": "We couldn't take the box away this time. Your photo is fine.",
  "not-used": "We couldn't use the box this time. Your photo is fine.",
  "still-there": "We couldn't take the box away this time. Your photo is fine.",
  nothing: "We found no item in the box, so the box isn't used.",
  cut: "We cut off something thin at the box, like a cable.",
  "left-out": "We left out something beside your item.",
};

/** What the box did, when the seller should know. */
export function ItemBoxNote({ kind, says, onChange, onWhole, onAgain, onClose }: { kind: BoxNoteKind; says?: string; onChange: () => void; onWhole: () => void; onAgain: () => void; onClose: () => void }) {
  const notTheirs = kind === "not-used" || kind === "still-there";
  const failure = overAnyTool(kind) || notTheirs;
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-2 min-h-11 px-3 lg:px-4 w-full bg-panel text-ink text-sm border-t pointer-events-auto rise-in">
      <span className="mr-auto py-1.5">{says ?? SAYS[kind]}</span>
      {failure && <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onAgain}>Try again</Button>}
      {!notTheirs && <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onChange}>Change the box</Button>}
      {!failure && <Button kind="quiet" className="text-sm! shrink-0 px-2!" onClick={onWhole}>Use the whole photo</Button>}
      <IconButton icon="close" label="Close message" className="-mr-2" onClick={onClose} />
    </div>
  );
}
