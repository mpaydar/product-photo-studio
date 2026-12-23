import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { photoUrl } from "../studio/server";
import { Button } from "../studio/ui";
import { getItem, patchItem, patchItemPhoto, uploadShot } from "./api";
import { AngleDrawing } from "./AngleDrawing";
import { isWear, listFor, listingOrder, photoFor, type Item, type Shot } from "./shots";

/**
 * Match your photos (UX guided angles §5, build B4): chosen photos placed on shots by two taps, a photo then a
 * slot, or a slot then a photo. Nothing is placed by guessing; placing only fills the list and the ring.
 */
export function MatchPhotos({ item, onItem, onTake, onDone }: {
  item: Item;
  onItem: (item: Item) => void;
  /** Take it now / Take them: the walk on that shot. */
  onTake: (shotId: string) => void;
  onDone: () => void;
}) {
  const slots = listFor(item.category);
  const main = item.photo_ids[0];
  const loose = listingOrder(item).filter((id) => id !== main && !item.shots[id]?.shot_id);
  const [held, setHeld] = useState<string>();
  const [asking, setAsking] = useState<Shot>();
  const [replace, setReplace] = useState<{ photo: string; shot: Shot; old: string }>();
  const [missing, setMissing] = useState<Shot[]>();
  const [problem, setProblem] = useState<string>();
  const [said, setSaid] = useState("");
  const [over, setOver] = useState<string>();

  const place = async (photo: string, shot: Shot, keepBoth?: boolean) => {
    setHeld(undefined);
    setAsking(undefined);
    const old = isWear(shot) ? undefined : photoFor(item, shot.id);
    // A slot holds one photo, except wear
    if (old && old !== photo && keepBoth === undefined) return setReplace({ photo, shot, old });
    try {
      let now = item;
      if (old && keepBoth === false) now = await patchItemPhoto(item.id, old, { shot_id: null });
      if (!(old && keepBoth)) {
        const index = isWear(shot) ? Object.values(item.shots).filter((s) => s.shot_id === shot.id).length : null;
        now = await patchItemPhoto(item.id, photo, { shot_id: shot.id, shot_index: index });
      }
      // The main photo replaced: the new one leads the listing, and the old one shows under "Not placed yet"
      if (old && keepBoth === false && old === main) now = await patchItem(now, { photo_ids: [photo, ...now.photo_ids.filter((id) => id !== photo)] });
      onItem(now);
      setSaid(`Placed in ${shot.title}.`);
    } catch {
      setProblem("That photo couldn't be placed. Try again.");
    }
  };
  /** Files dropped from the desktop onto a slot: added to the item on that shot. */
  const dropFiles = async (files: File[], shot?: Shot) => {
    try {
      const images = files.filter((f) => f.type.startsWith("image/"));
      const old = shot && !isWear(shot) ? photoFor(item, shot.id) : undefined;
      // On the stage, or on a slot that has its photo: added unplaced first (a filled slot then asks Replace or Keep both)
      if (!shot || old) {
        const added: string[] = [];
        for (const file of images.slice(0, shot ? 1 : 24)) added.push((await uploadShot(item.id, file, {})).image_id);
        onItem(await getItem(item.id));
        if (shot && old && added[0]) setReplace({ photo: added[0], shot, old });
        else setSaid(`Added to Not placed yet.`);
        return;
      }
      let index = Object.values(item.shots).filter((s) => s.shot_id === shot.id).length;
      for (const file of images.slice(0, isWear(shot) ? 10 : 1)) {
        await uploadShot(item.id, file, { id: shot.id, index: isWear(shot) ? index++ : undefined, keepBackground: shot.keep_background });
      }
      onItem(await getItem(item.id));
      setSaid(`Placed in ${shot.title}.`);
    } catch {
      setProblem("That photo couldn't be added. Try again.");
    }
  };
  // Arrows move between slots, Esc puts the photo down
  const onSlotKey = (e: KeyboardEvent<HTMLOListElement>) => {
    if (e.key === "Escape" && held) {
      setHeld(undefined);
      return;
    }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key];
    if (!step) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-slot]")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    buttons[Math.max(0, Math.min(buttons.length - 1, at + step))].focus();
  };
  const unplace = async (photo: string) => {
    try {
      onItem(await patchItemPhoto(item.id, photo, { shot_id: null }));
    } catch {
      setProblem("That photo couldn't be moved. Try again.");
    }
  };
  const slotsRef = useRef<HTMLOListElement>(null);
  // Picked up: on to the first open slot, where the arrows move and Enter places it
  const pickUp = (id: string) => {
    if (held === id) return setHeld(undefined);
    setHeld(id);
    const buttons = [...(slotsRef.current?.querySelectorAll<HTMLButtonElement>("button[data-slot]") ?? [])];
    (buttons.find((b) => !b.getAttribute("aria-label")?.endsWith(", placed")) ?? buttons[0])?.focus();
  };
  const tapSlot = (shot: Shot) => {
    if (held) return void place(held, shot);
    setAsking(shot);
  };
  const done = () => {
    const open = slots.filter((s) => s.required && !isWear(s) && !photoFor(item, s.id));
    if (open.length) setMissing(open);
    else onDone();
  };

  const thumb = (id: string, className = "") => <img src={photoUrl(id, { preview: true })} alt="" className={`object-cover rounded-control ${className}`} />;
  return (
    <section aria-label="Match your photos" className="rounded-sheet bg-panel border p-3 space-y-3"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) void dropFiles([...e.dataTransfer.files]);
      }}>
      <h2 className="font-semibold">Match your photos</h2>
      {held && <p role="status" className="text-sm text-accent">Now tap a shot for this photo</p>}
      {problem && <p role="alert" className="text-sm text-warn">{problem}</p>}
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      <ol ref={slotsRef} className="grid grid-cols-4 gap-2" onKeyDown={onSlotKey}>
        {slots.map((s) => {
          const photos = isWear(s) ? listingOrder(item).filter((id) => item.shots[id]?.shot_id === s.id) : [photoFor(item, s.id)].filter((x): x is string => Boolean(x));
          return (
            <li key={s.id} className="relative">
              <button type="button" data-slot aria-label={`${s.title}${photos.length ? ", placed" : ""}`} onClick={() => tapSlot(s)}
                onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver(undefined)}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setOver(undefined);
                  const photo = e.dataTransfer.getData("text/x-photo");
                  if (photo) void place(photo, s);
                  else if (e.dataTransfer.files.length) void dropFiles([...e.dataTransfer.files], s);
                }}
                className={`relative w-full aspect-square rounded-control grid place-items-center overflow-hidden outline-none focus-visible:ring-3 ring-accent focus-visible:ring-accent ${photos.length ? "" : "border border-dashed border-control"} ${held ? "ring-1 ring-accent/50" : ""}`}>
                {photos.length ? thumb(photos[0], "size-full") : <AngleDrawing angle={s.angle} />}
                {over === s.id && <span className="absolute inset-0 grid place-items-center bg-accent text-accent-ink text-xs font-semibold">Drop here</span>}
              </button>
              <span className="block mt-0.5 text-xs leading-tight truncate">{s.chip}</span>
              {photos.length > 0 && photos[0] !== main && (
                <button type="button" aria-label={`Take the photo off ${s.title}`} onClick={() => void unplace(photos[0])}
                  className="absolute -top-2 -right-2 size-11 grid place-items-center rounded-full outline-none focus-visible:ring-2 ring-accent">
                  <span className="size-6 grid place-items-center rounded-full border border-control bg-toast text-ink text-sm">×</span>
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <div>
        <h3 className="text-sm font-semibold mb-1">Not placed yet</h3>
        {loose.length ? (
          <ul className="flex flex-wrap gap-2">
            {loose.map((id, i) => (
              <li key={id}>
                {/* A div, not a button: Firefox won't start a drag from a button */}
                <div role="button" tabIndex={0} draggable aria-pressed={held === id} aria-label={`Photo ${i + 1}`} onClick={() => pickUp(id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickUp(id); }
                    if (e.key === "Escape") setHeld(undefined);
                  }}
                  onDragStart={(e) => { e.dataTransfer.setData("text/x-photo", id); e.dataTransfer.effectAllowed = "move"; }}
                  className={`cursor-grab rounded-control outline-none focus-visible:ring-2 ring-accent ${held === id ? "ring-3 ring-accent" : ""}`}>{thumb(id, "size-21")}</div>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Every photo is placed.</p>}
      </div>
      <Button kind="primary" className="w-full min-h-11" onClick={done}>Done</Button>

      {asking && (
        <Ask title={`Which photo is ${asking.title}?`} onClose={() => setAsking(undefined)}>
          <ul className="flex flex-wrap gap-2">
            {loose.map((id, i) => <li key={id}><button type="button" aria-label={`Photo ${i + 1}`} className="block rounded-control outline-none focus-visible:ring-2 ring-accent" onClick={() => void place(id, asking)}>{thumb(id, "size-21")}</button></li>)}
          </ul>
          <Button className="w-full min-h-11" onClick={() => { const shot = isWear(asking) ? "wear" : asking.id; setAsking(undefined); onTake(shot); }}>Take it now</Button>
        </Ask>
      )}
      {replace && (
        <Ask title={`Replace the ${replace.shot.title} photo?`} onClose={() => setReplace(undefined)}>
          <div className="flex gap-2">
            <Button kind="primary" className="flex-1 min-h-11" onClick={() => { const r = replace; setReplace(undefined); void place(r.photo, r.shot, false); }}>Replace</Button>
            <Button className="flex-1 min-h-11" onClick={() => setReplace(undefined)}>Keep both</Button>
          </div>
        </Ask>
      )}
      {missing && (
        <Ask title={`${missing.length} shot${missing.length === 1 ? "" : "s"} still missing: ${missing.map((s) => s.title).join(", ")}`} onClose={() => setMissing(undefined)}>
          <div className="flex gap-2">
            <Button kind="primary" className="flex-1 min-h-11" onClick={() => { const shot = missing[0].id; setMissing(undefined); onTake(shot); }}>Take them</Button>
            <Button className="flex-1 min-h-11" onClick={() => { setMissing(undefined); onDone(); }}>Later</Button>
          </div>
        </Ask>
      )}
    </section>
  );
}

function Ask({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined}
          className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md rounded-sheet bg-panel p-5 space-y-3 outline-none">
          <Dialog.Title className="text-[19px] font-bold">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
