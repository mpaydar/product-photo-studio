import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { EditState } from "../editor/editState";
import { loadFonts, Renderer, type Pictures } from "../editor/render";
import { ApiError } from "../lib/http";
import type { Versions, Which } from "./edits";
import { loadPicture } from "./pictures";
import { photoUrl } from "./server";
import { Button, IconButton } from "./ui";
import { aboutVersion, mayShowErased, showsHidden } from "./versions";

const SIDE = 1200;

async function openPictures(imageId: string, { source, brush, background }: EditState): Promise<Pictures> {
  const original = photoUrl(imageId, { revision: source.originalRevision });
  const [photo, behind, backdrop] = await Promise.all([
    loadPicture(source.removeBackground ? photoUrl(imageId, { revision: source.cutoutRevision }) : original, SIDE),
    source.removeBackground && brush.some((s) => s.mode === "restore") ? loadPicture(original, SIDE) : undefined,
    background.kind === "image" ? loadPicture(photoUrl(background.imageId), SIDE) : undefined,
    loadFonts(),
  ]);
  return { photo, original: behind, background: backdrop };
}

/**
 * The place for a question only the seller can answer about a photo (see Question in edits.ts). Closing it decides
 * nothing; Save goes on waiting. `answer` runs one answer at a time and says what went wrong.
 */
export function QuestionFrame({ title, line, wide = false, onClose, children }: {
  title: string;
  line: string;
  wide?: boolean;
  onClose: () => void;
  /** `answer` is given what to do, which answers true when the photo was changed once more, so it's asked again. */
  children: (busy: boolean, answer: (run: () => Promise<boolean>) => void) => ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  const answer = async (run: () => Promise<boolean>) => {
    setBusy(true);
    setSaid(undefined);
    try {
      if (await run()) setSaid("This photo was changed again. Check it once more.");
    } catch (err) {
      setSaid(err instanceof ApiError ? "Can't reach the server, so nothing was changed. Try again." : (err as Error).message);
    }
    setBusy(false);
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content data-question onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
          className={`fixed z-50 inset-x-0 bottom-0 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 ${wide ? "sm:w-[56rem]" : "sm:w-[36rem]"} sm:max-w-[94vw] max-h-[92dvh] overflow-y-auto rounded-t-sheet sm:rounded-sheet bg-panel outline-none safe-bottom`}>
          <div className="p-4 pt-2 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
              <IconButton icon="close" label="Close" onClick={onClose} />
            </div>
            <Dialog.Description className="text-muted">{line}</Dialog.Description>
            {said && <p role="alert" className="text-warn">{said}</p>}
            {children(busy, (run) => void answer(run))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * A photo changed in two places that can't be combined without showing something hidden or erased: the seller looks at
 * both and keeps one. Neither is recommended, as the app can't know.
 */
export function VersionChoice({ imageId, versions, onKeep, onClose }: {
  imageId: string;
  versions: Versions;
  onKeep: (which: Which) => Promise<boolean>;
  onClose: () => void;
}) {
  const [large, setLarge] = useState(false);
  const { here, there, maybeRetaken } = versions;
  return (
    <QuestionFrame title="This photo was edited on two devices" line="Choose the version to keep. Check what's hidden before you save." wide={large} onClose={onClose}>
      {(busy, answer) => (
        <>
          {maybeRetaken && <p className="text-warn">This photo may have been retaken since. Check that the hidden parts are still in the right place.</p>}
          <div className={`grid gap-3 ${large ? "grid-cols-1" : "grid-cols-2"}`}>
            <Version name="This version" imageId={imageId} state={here} other={there} large={large} busy={busy} onSize={() => setLarge(!large)} onKeep={() => answer(() => onKeep("here"))} />
            <Version name="Another version" imageId={imageId} state={there} other={here} large={large} busy={busy} onSize={() => setLarge(!large)} onKeep={() => answer(() => onKeep("there"))} />
          </div>
        </>
      )}
    </QuestionFrame>
  );
}

/** One look drawn on the photo, for a question about it. `children`: what goes with it, told whether it could be drawn. */
export function Drawn({ imageId, state, label, height, maxHeight, children }: {
  imageId: string; state: EditState; label: string; height: string; maxHeight: string;
  children: (drawn: "no" | "yes" | "failed", again: () => void) => ReactNode;
}) {
  const { canvas, drawn, again } = useDrawn(imageId, state);
  return (
    <>
      <div data-drawn={drawn} className={`grid place-items-center w-full ${height} rounded-control bg-paper overflow-hidden`}>
        <canvas ref={canvas} role="img" aria-label={label} hidden={drawn !== "yes"} className={`checkerboard max-w-full ${maxHeight}`} />
        {drawn !== "yes" && <span className="p-2 text-sm text-muted">{drawn === "no" ? "Opening…" : "This picture can't be opened."}</span>}
      </div>
      {children(drawn, again)}
    </>
  );
}

function useDrawn(imageId: string, state: EditState) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<"no" | "yes" | "failed">("no");
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    setDrawn("no");
    openPictures(imageId, state).then((pictures) => {
      if (!current || !canvas.current) return;
      new Renderer().render(canvas.current, state, pictures, { maxSide: SIDE });
      setDrawn("yes");
    }).catch(() => current && setDrawn("failed"));
    return () => { current = false; };
  }, [imageId, state, round]);
  return { canvas, drawn, again: () => setRound((n) => n + 1) };
}

function Version({ name, imageId, state, other, large, busy, onSize, onKeep }: {
  name: string; imageId: string; state: EditState; other: EditState; large: boolean; busy: boolean; onSize: () => void; onKeep: () => void;
}) {
  const { canvas, drawn, again } = useDrawn(imageId, state);
  return (
    <section aria-label={name} data-drawn={drawn} className="min-w-0 flex flex-col gap-2 rounded-control border p-2">
      <button type="button" aria-label={`${name}: ${large ? "show smaller" : "show larger"}`} onClick={onSize}
        className={`grid place-items-center w-full ${large ? "h-[60dvh]" : "h-[26dvh]"} rounded-control bg-paper overflow-hidden outline-none focus-visible:ring-2 ring-accent`}>
        <canvas ref={canvas} hidden={drawn !== "yes"} className={`checkerboard max-w-full ${large ? "max-h-[60dvh]" : "max-h-[26dvh]"}`} />
        {drawn !== "yes" && <span className="p-2 text-sm text-muted">{drawn === "no" ? "Opening…" : "This version's picture can't be opened."}</span>}
      </button>
      <h3 className="font-semibold">{name}</h3>
      <p className="text-sm text-muted">{aboutVersion(state, other)}</p>
      {showsHidden(state, other) && <p className="text-sm text-warn">Shows a part that&apos;s hidden on the other one.</p>}
      {mayShowErased(state, other) && <p className="text-sm text-warn">May show a part that&apos;s erased on the other one.</p>}
      {/* Never kept unseen */}
      {drawn === "failed"
        ? <Button className="mt-auto min-h-11 w-full" onClick={again}>Try again</Button>
        : <Button className="mt-auto min-h-11 w-full" aria-label={`Keep ${name.toLowerCase()}`} disabled={busy || drawn !== "yes"} onClick={onKeep}>Keep this one</Button>}
    </section>
  );
}
