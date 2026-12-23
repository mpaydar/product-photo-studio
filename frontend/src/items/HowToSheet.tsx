import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { Button, Chip } from "../studio/ui";
import { COVER_LINE, howToFor, PHOTO_LINE, rememberDevice, rememberedDevice } from "./howTo";
import type { Shot } from "./shots";

/** The how-to card: a sheet on the phone, centred on the computer. */
export function HowToSheet({ itemId, shot, onPhoto, onScreenshot, onClose }: {
  itemId: string;
  shot: Shot;
  onPhoto: () => void;
  onScreenshot: () => void;
  onClose: () => void;
}) {
  const cards = howToFor(shot.id, shot.hint);
  const [device, setDevice] = useState(() => rememberedDevice(itemId, shot.id) ?? cards[0].device);
  const card = cards.find((c) => c.device === device) ?? cards[0];
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined}
          className="fixed z-50 inset-x-3 bottom-3 max-h-[88dvh] overflow-y-auto thin-scroll sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md rounded-sheet bg-panel p-5 space-y-3 outline-none">
          <Dialog.Title className="text-[19px] font-bold">{shot.title}</Dialog.Title>
          {cards.length > 1 && (
            <div role="radiogroup" aria-label="Your device" className="flex flex-wrap gap-1.5">
              {cards.map((c) => (
                <Chip key={c.device} role="radio" aria-checked={c.device === card.device} active={c.device === card.device} className="min-h-11"
                  onClick={() => { setDevice(c.device); rememberDevice(itemId, shot.id, c.device); }}>{c.device}</Chip>
              ))}
            </div>
          )}
          {card.steps && <ol className="list-decimal pl-5 space-y-1 text-[15px]">{card.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
          {card.command ? (
            <div>
              <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-11 rounded-control text-left text-[15px] font-medium underline underline-offset-2 outline-none focus-visible:ring-2 ring-accent">
                {card.show} · {open ? "Hide the steps" : "Show the steps"}
              </button>
              {open && (
                <div className="space-y-2 mt-1">
                  <ol className="list-decimal pl-5 space-y-1 text-[15px]">{card.command.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                  {/* Typed by the seller: no copy button and no paste, anywhere */}
                  <p className="font-mono text-[15px] bg-paper rounded-control px-3 py-2 select-text">{card.command.line}</p>
                  <p className="text-sm">{card.command.note}</p>
                </div>
              )}
            </div>
          ) : !card.steps && <p className="text-[15px]">{card.show ?? shot.hint}</p>}
          {card.source && <a className="inline-flex items-center min-h-11 rounded-control text-sm underline underline-offset-2 outline-none focus-visible:ring-2 ring-accent" href={card.source.url} target="_blank" rel="noopener">{card.source.label}</a>}
          <p className="text-sm text-muted">{PHOTO_LINE}</p>
          <p className="text-sm text-muted">{COVER_LINE}</p>
          <Button kind="primary" icon="camera" className="w-full min-h-11" onClick={onPhoto}>Take a photo of the screen</Button>
          <Button className="w-full min-h-11" onClick={onScreenshot}>Use a screenshot</Button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
