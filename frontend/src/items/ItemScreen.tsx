import { useCallback, useEffect, useRef, useState } from "react";
import { photoUrl } from "../studio/server";
import { Button, buttonClass } from "../studio/ui";
import { sureCategory } from "./CategoryPicker";
import { getItem, patchItem, patchItemPhoto, setNoWear } from "./api";
import { AngleDrawing } from "./AngleDrawing";
import { categoryLabel } from "./CategoryPicker";
import { isWear, listFor, listingOrder, photoFor, readiness, type Item, type Shot } from "./shots";
import { MatchPhotos } from "./MatchPhotos";
import { isGone } from "./problems";
import { SaveAllBar } from "../studio/SaveAllBar";
import { usePhotos } from "../studio/photos";
import { PhoneDialog } from "./PhoneDialog";
import { FolderGrid } from "./FolderGrid";
import { FolderName } from "./FolderName";
import { ShotWalk } from "./ShotWalk";

const TIP_SEEN = (id: string) => `studio.item.tip.${id}`;

/** The item page (UX Items G-item): the main photo, the tray, and the shots buyers look for. */
export function ItemScreen({ itemId, walkFrom }: { itemId: string; walkFrom?: string }) {
  const [served, setServed] = useState<Item>();
  const [problem, setProblem] = useState<string>();
  const [walk, setWalk] = useState<{ start?: string } | undefined>(walkFrom !== undefined ? { start: walkFrom || undefined } : undefined);
  const [matched, setMatched] = useState(false);
  // Once shown, the Match card stays until Done, so its last "Placed in…" and the missing-shots prompt are seen
  const matching = useRef(false);
  const [saving, setSaving] = useState(false);
  // The bar's height, so the page keeps room for it (as Home does)
  const [barHeight, setBarHeight] = useState(0);
  const studioPhotos = usePhotos((st) => st.photos);
  const [phone, setPhone] = useState(false);
  // A move or rename that didn't reach the server
  const [unsaved, setUnsaved] = useState<string>();
  const onComputer = useState(() => !window.matchMedia("(pointer: coarse)").matches)[0];
  // The turn-on tip, once per item
  const [tipShown] = useState(() => {
    try {
      return localStorage.getItem(TIP_SEEN(itemId)) !== "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!tipShown || !served || !listFor(served.category).some((s) => s.shows_it_works)) return;
    try {
      localStorage.setItem(TIP_SEEN(itemId), "1");
    } catch {
      // Shown again next time
    }
  }, [tipShown, served, itemId]);
  // Counts the looks that failed, so the next one is still planned
  const [missed, setMissed] = useState(0);
  const load = useCallback(() => getItem(itemId).then((now) => {
    setServed(now);
    setProblem(undefined);
  }, (err) => {
    // Without a connection, what's already here stays (and an open walk with it)
    setProblem(isGone(err) ? "gone" : "offline");
    setMissed((n) => n + 1);
  }), [itemId]);
  useEffect(() => {
    void load();
    const again = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", again);
    window.addEventListener("online", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("online", again);
    };
  }, [load]);
  // Once per item: the detector's guess becomes the category, and the main photo goes on the list's first shot
  // A file let go outside the Match card never makes the browser leave the app
  useEffect(() => {
    const stop = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);
  const settled = useRef(false);
  // The walk waits for this, so a sure guess opens its list rather than "What is it?"
  const [settledNow, setSettledNow] = useState(false);
  useEffect(() => {
    if (!served || settled.current) return;
    // The detector may still be looking at the main photo: wait for its guess while photos are being cleaned
    if (served.category === null && !served.guess && served.cutouts?.queued) return;
    settled.current = true;
    void (async () => {
      let now = served;
      try {
        const guessed = sureCategory(served.guess as { category?: string | null; score?: number } | null);
        if (now.category === null && guessed) now = await patchItem(now, { category: guessed });
        const main = now.photo_ids[0];
        const first = listFor(now.category)[0];
        if (main && !now.shots[main]?.shot_id && !photoFor(now, first.id)) now = await patchItemPhoto(now.id, main, { shot_id: first.id });
        if (now !== served) setServed(now);
      } catch {
        // Left as it is; the seller can still pick and place
      }
      setSettledNow(true);
    })();
  }, [served]);
  // While photos are being cleaned, the line counts them
  useEffect(() => {
    if (!served?.cutouts?.queued) return;
    const timer = setTimeout(() => void load(), 5000);
    return () => clearTimeout(timer);
  }, [served, load, missed]);

  if (problem === "gone" || (problem && !served)) return (
    <div className="p-6 space-y-3">
      <p role="alert" className="text-muted">{problem === "gone" ? "This item can't be opened. It may have been deleted." : "This item can't be opened right now. Check your connection."}</p>
      <div className="flex gap-2">
        {problem === "offline" && <Button kind="primary" className="min-h-11" onClick={() => void load()}>Try again</Button>}
        <a href="#/" className={`${buttonClass("plain")} min-h-11`}>‹ Home</a>
      </div>
    </div>
  );
  if (!served) return <p className="p-6 text-muted">Opening your item…</p>;
  const item: Item = served;
  const shots = listFor(item.category);
  const works = shots.filter((s) => s.shows_it_works && !isWear(s));
  const plain = shots.filter((s) => !s.shows_it_works && !isWear(s));
  const ready = readiness(item);
  const order = listingOrder(item);
  const main = order[0];
  const cutouts = item.cutouts;
  const tip = works.length > 0 && tipShown;
  const wearPhotos = order.filter((id) => item.shots[id]?.shot_id?.endsWith(".flaw"));

  const row = (s: Shot) => {
    const photo = photoFor(item, s.id);
    return (
      <li key={s.id} className="flex items-center gap-3 min-h-14 py-1">
        {photo ? <img src={photoUrl(photo, { preview: true })} alt="" className="size-12 rounded-control object-cover" /> : <AngleDrawing angle={s.angle} className="size-12" />}
        <span className="flex-1 min-w-0">
          <span className="block truncate font-medium">{s.title}</span>
          <span className="block text-sm text-muted">{photo ? "Done" : s.required ? "Required" : "Optional"}</span>
        </span>
        {photo ? <span aria-label="Done" className="text-accent text-lg px-3">✓</span>
          : <Button kind={s.required ? "primary" : undefined} className="min-h-11" aria-label={`Take: ${s.title}`} onClick={() => setWalk({ start: s.id })}>Take</Button>}
      </li>
    );
  };

  return (
    <div className="min-h-dvh bg-paper lg:flex" style={saving && barHeight ? { paddingBottom: barHeight + 24 } : undefined}>
      <div className="lg:flex-1 lg:min-w-0 lg:p-6">
        <div className="flex items-center gap-2 p-2 lg:p-0 lg:mb-4">
          <a href="#/" className="min-h-11 px-3 grid place-items-center rounded-control text-sm font-semibold outline-none focus-visible:ring-2 ring-accent">‹ Home</a>
          <FolderName name={item.title || categoryLabel(item.category)} count={order.length}
            onRename={(title) => {
              setServed({ ...item, title });
              patchItem(item, { title }).then(setServed, () => {
                setUnsaved("The new name wasn't saved. Check your connection and try again.");
                void load();
              });
            }} />
          <span className="text-sm text-muted tabular-nums pr-3" aria-label={`${ready.done} of ${ready.total} required shots`}>{ready.done}/{ready.total}</span>
          {/* The user's ask by name: the whole folder, straight to Downloads (or shared on a phone) */}
          <Button kind={saving ? "plain" : "primary"} icon={saving ? undefined : "download"} className="min-h-11 shrink-0" aria-expanded={saving} data-save-folder
            onClick={() => setSaving((on) => !on)}>{saving ? "Done" : "Save folder"}</Button>
        </div>
        {main && <img src={photoUrl(main, { preview: true })} alt="Main photo" className="w-full max-h-[50dvh] lg:max-h-[70dvh] object-contain bg-panel lg:rounded-sheet" />}
        {unsaved && <p role="alert" className="px-3 pt-2 text-sm">{unsaved}</p>}
        <FolderGrid order={order} arranged={!!item.custom_order}
          onArrange={(photo_ids) => {
            setUnsaved(undefined);
            setServed({ ...item, photo_ids, custom_order: true });
            patchItem(item, { photo_ids, custom_order: true }).then(setServed, () => {
              setUnsaved("The new order wasn't saved. Check your connection and try again.");
              void load();
            });
          }}
          onShotOrder={() => {
            setUnsaved(undefined);
            patchItem(item, { custom_order: false }).then(setServed, () => setUnsaved("That didn't reach the server. Try again."));
          }} />
      </div>
      <aside className="space-y-3 p-3 lg:w-[456px] lg:shrink-0 lg:border-l lg:bg-panel lg:h-dvh lg:overflow-y-auto thin-scroll">
        {cutouts && cutouts.queued > 0 && <p role="status" className="text-sm text-muted">Cleaning {cutouts.done} of {cutouts.done + cutouts.queued} photos…</p>}
        {/* Chosen photos not on a shot yet: placed by two taps, never by guessing */}
        {!matched && (matching.current ||= order.some((id) => id !== main && !item.shots[id]?.shot_id)) && (
          <MatchPhotos item={item} onItem={setServed} onTake={(shot) => setWalk({ start: shot })} onDone={() => setMatched(true)} />
        )}
        <section className="rounded-sheet bg-panel border p-3">
          <h2 className="font-semibold">{categoryLabel(item.category)}: {shots.length} shots buyers look for</h2>
          <p className="text-sm text-muted">Use soft, even light, and no flash.</p>
          {tip && <p className="text-sm mt-1">Turn the {categoryLabel(item.category).toLowerCase()} on now, so it's ready for the screen shots.</p>}
          <ul className="divide-y mt-2">{plain.map(row)}</ul>
        </section>
        {works.length > 0 && (
          <section className="rounded-sheet bg-panel border p-3">
            <h2 className="font-semibold">Shows it works · {works.filter((s) => photoFor(item, s.id)).length} of {works.length}</h2>
            <ul className="divide-y mt-1">{works.map(row)}</ul>
          </section>
        )}
        <section className="rounded-sheet bg-panel border p-3">
          {wearPhotos.length ? (
            <p className="flex items-center gap-2">
              {wearPhotos.map((id) => <img key={id} src={photoUrl(id, { preview: true })} alt="Wear close-up" className="size-12 rounded-control object-cover" />)}
              <Button className="min-h-11 ml-auto" onClick={() => setWalk({ start: "wear" })}>Another</Button>
            </p>
          ) : item.no_wear ? (
            <p className="flex items-center min-h-11">No visible wear ✓
              <button type="button" className="ml-auto min-h-11 px-2 rounded-control text-sm text-accent underline outline-none focus-visible:ring-2 ring-accent" onClick={() => void setNoWear(item, false).then(setServed, () => undefined)}>Change</button>
            </p>
          ) : (
            <Button className="w-full min-h-11" onClick={() => setWalk({ start: "wear" })}>+ Add a close-up of any wear</Button>
          )}
        </section>
        {/* On the computer: the phone takes the shots, which arrive here */}
        {onComputer && <Button className="w-full min-h-11" onClick={() => setPhone(true)}>Take the missing shots on your phone</Button>}
      </aside>
      {phone && <PhoneDialog item={item} onItem={setServed} onClose={() => setPhone(false)} />}
      {walk && settledNow && <ShotWalk item={item} start={walk.start} onItem={setServed} onClose={() => {
        setWalk(undefined);
        void load();
      }} />}
      {saving && (
        <SaveAllBar asFolder={item.title || categoryLabel(item.category)} onHeight={setBarHeight}
          chosen={order.map((id) => studioPhotos.find((p) => p.imageId === id)).filter((p) => p !== undefined)} />
      )}
    </div>
  );
}
