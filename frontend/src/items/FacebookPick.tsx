import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import { photoUrl } from "../studio/server";
import { Button } from "../studio/ui";
import { facebookPick, listingOrder, type Item } from "./shots";

/** Not mounted yet: it belongs on Ready to post → Facebook and in the Save sheet with Facebook chosen (UX), not on the item page.
 * B9: Facebook's 7. The seller's own choice is kept per item in this browser; otherwise the most useful 7. */
const FB_LIMIT = 7;
const key = (id: string) => `studio.item.facebook.${id}`;

function chosen(id: string): string[] | undefined {
  try {
    const raw = localStorage.getItem(key(id));
    const ids = raw ? (JSON.parse(raw) as unknown) : undefined;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : undefined;
  } catch {
    return undefined;
  }
}

function keep(id: string, ids: string[] | undefined) {
  try {
    if (ids) localStorage.setItem(key(id), JSON.stringify(ids));
    else localStorage.removeItem(key(id));
  } catch {
    // Not kept
  }
}

/** The photos Facebook gets, in listing order: the seller's choice (photos still on the item), else facebookPick. */
export function facebookPhotos(item: Item): string[] {
  const mine = chosen(item.id)?.filter((id) => item.photo_ids.includes(id));
  if (!mine?.length) return facebookPick(item, FB_LIMIT);
  return listingOrder(item).filter((id) => mine.includes(id)).slice(0, FB_LIMIT);
}

/** The rest go to "extra", never dropped. */
export const facebookExtra = (item: Item): string[] => {
  const pick = facebookPhotos(item);
  return listingOrder(item).filter((id) => !pick.includes(id));
};

export function FacebookPick({ item, onComputer }: { item: Item; onComputer: boolean }) {
  const [, redraw] = useState(0);
  const [changing, setChanging] = useState<string[]>();
  // Only when there's a choice to make
  if (item.photo_ids.length <= FB_LIMIT) return null;
  const pick = facebookPhotos(item);
  const order = listingOrder(item);
  const thumb = (id: string, className: string) => <img src={photoUrl(id, { preview: true })} alt="" className={`object-cover rounded-control ${className}`} />;
  const toggle = (id: string) =>
    setChanging((c) => (!c ? c : c.includes(id) ? c.filter((x) => x !== id) : c.length < FB_LIMIT ? [...c, id] : c));
  return (
    <section className="rounded-sheet bg-panel border p-3 space-y-2">
      <h2 className="font-semibold">Facebook: {pick.length} photos</h2>
      <ol className="flex flex-wrap gap-1.5">
        {pick.map((id, i) => (
          <li key={id} className="relative">
            {thumb(id, "size-12")}
            <span className="absolute top-0.5 left-0.5 rounded-full bg-ink/80 text-white text-xs px-1.5">{i + 1}</span>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">
        Facebook: the {FB_LIMIT} most useful photos.{onComputer && " The rest are in \u2018extra\u2019."}
        <button type="button" className="ml-1 min-h-11 px-1 text-accent underline" onClick={() => setChanging(pick)}>Change</button>
      </p>
      {changing && (
        <Dialog.Root open onOpenChange={(open) => !open && setChanging(undefined)}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
            <Dialog.Content aria-describedby={undefined}
              className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md max-h-[85dvh] overflow-y-auto rounded-sheet bg-panel p-5 space-y-3 outline-none">
              <Dialog.Title className="text-[19px] font-bold">Photos for Facebook</Dialog.Title>
              <p className="text-sm text-muted" aria-live="polite">{changing.length} of {FB_LIMIT} chosen</p>
              <ul className="grid grid-cols-4 gap-2">
                {order.map((id, i) => {
                  const on = changing.includes(id);
                  const full = !on && changing.length >= FB_LIMIT;
                  return (
                    <li key={id}>
                      <label className={`relative block rounded-control ${on ? "ring-3 ring-accent" : ""} ${full ? "opacity-50" : ""}`}>
                        <input type="checkbox" className="absolute top-1 left-1 size-5" checked={on} disabled={full}
                          aria-label={`Photo ${i + 1}`} onChange={() => toggle(id)} />
                        {thumb(id, "aspect-square w-full")}
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="flex gap-2">
                <Button className="flex-1 min-h-11" onClick={() => {
                  keep(item.id, undefined);
                  setChanging(undefined);
                  redraw((n) => n + 1);
                }}>Most useful 7</Button>
                <Button kind="primary" className="flex-1 min-h-11" disabled={!changing.length} onClick={() => {
                  keep(item.id, changing);
                  setChanging(undefined);
                  redraw((n) => n + 1);
                }}>Done</Button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </section>
  );
}
