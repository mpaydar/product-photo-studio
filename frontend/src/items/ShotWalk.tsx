import { useEffect, useRef, useState } from "react";
import { photoUrl } from "../studio/server";
import { Button, Icon } from "../studio/ui";
import { deleteItemPhoto, getItem, patchItem, patchItemPhoto, restoreItemPhoto, setNoWear, uploadShot } from "./api";
import { AngleDrawing } from "./AngleDrawing";
import { CategoryPicker, categoryLabel } from "./CategoryPicker";
import { blendOf, mayOffer, retakeText, type Blend, type EdgeCheck } from "./contrast";
import { HowToSheet } from "./HowToSheet";
import { request } from "../lib/http";
import { canSendAgain, whyNot } from "./problems";
import { isWear, kicker, listFor, nextShot, photoFor, progress, walkFor, wearShot, type Item, type Shot } from "./shots";

const PRIVACY = "Anything on the screen can be read by buyers. Show a blank or plain screen, not your email or accounts.";
// A screen that shows it works can't be blank
const PRIVACY_WORKS = "Anything on the screen can be read by buyers. Check that your name, email and accounts aren't on it.";
const LIGHT = "Use soft, even light, and no flash.";

/** A photo taken here, shown in the strip while it uploads. */
interface Pending {
  shotId: string;
  url: string;
}

/** A photo to send, on its shot. */
interface Photo {
  shot: Shot;
  file: File;
  asScreenshot: boolean;
  /** A close-up's place among them. */
  index?: number;
  /** The photos on the shot when this one was taken: it replaces the first. */
  before: string[];
}
/** One that didn't upload, kept while the walk is open; told: its message has been cleared by a later upload. */
interface Unsent extends Photo {
  why: string;
  told: boolean;
}
const onShot = (item: Item, shotId: string) => item.photo_ids.filter((id) => item.shots[id]?.shot_id === shotId);
const shotName = (shot: Shot) => (isWear(shot) ? "Your close-up" : shot.title);

type Card = { kind: "shot"; shot: Shot } | { kind: "wear" } | { kind: "skipped"; shots: Shot[] };

/**
 * The walk with the phone's own camera (UX guided angles §2, §4): one shot card between photos. The photo is
 * taken with the system camera; the next card shows at once while it uploads.
 */
export function ShotWalk({ item, start, onItem, onClose, onUnsent, leaving }: {
  item: Item;
  start?: string;
  onItem: (item: Item) => void;
  onClose: () => void;
  /** How many photos didn't upload, so the item page can hold the walk open when Back would lose them. */
  onUnsent?: (count: number) => void;
  /** Back was pressed with photos not uploaded: asked first, never dropped silently. */
  leaving?: { onStay: () => void; onLeave: () => void };
}) {
  const walk = walkFor(item.category);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [askedSkipped, setAskedSkipped] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [problem, setProblem] = useState<string>();
  const [unsent, setUnsent] = useState<Unsent[]>([]);
  const toldUnsent = useRef(onUnsent);
  toldUnsent.current = onUnsent;
  useEffect(() => toldUnsent.current?.(unsent.length), [unsent.length]);
  /** An upload worked, so the message goes; the shots that didn't upload stay marked, with Try again. */
  const sentOne = () => {
    setProblem(undefined);
    setUnsent((u) => u.map((x) => ({ ...x, told: true })));
  };
  const [replaced, setReplaced] = useState<{ old: string; now: string }>();
  const [moved, setMoved] = useState<{ category: string | null; shots: Item["shots"] }>();
  // No category yet (the item page uses a sure guess first): "What is it?" opens by itself, never a wrong list
  const [picking, setPicking] = useState(item.category === null);
  // Close-ups: numbered after those already on the item; the count says "Close-up 2" and offers "That's all"
  const wearOn = Object.values(item.shots).filter((s) => s.shot_id === wearShot(item.category).id);
  const [closeUps, setCloseUps] = useState(wearOn.length);
  const nextWearIndex = useRef(wearOn.reduce((n, s) => Math.max(n, (s.shot_index ?? 0) + 1), 0));
  // Only the newest answer about the item counts, whatever order they arrive in
  const asked = useRef(0);
  const refresh = async () => {
    const mine = ++asked.current;
    const now = await getItem(item.id);
    if (mine === asked.current) onItem(now);
  };
  const first = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const screenshot = useRef<HTMLInputElement>(null);
  const [howTo, setHowTo] = useState(false);
  const latest = useRef(item);
  latest.current = item;

  const taken = (shotId: string) => Boolean(photoFor(item, shotId)) || pending.some((p) => p.shotId === shotId);
  const firstCard = (): Card => {
    if (start === "wear") return { kind: "wear" };
    const chosen = start && walk.find((s) => s.id === start);
    if (chosen) return { kind: "shot", shot: chosen };
    const next = nextShot(item, skipped);
    return next?.kind === "shot" ? next : { kind: "wear" };
  };
  const [card, setCard] = useState<Card>(firstCard);
  // A link to another shot while the walk is open moves the card there; the walk itself (and what it holds) stays
  const [shownStart, setShownStart] = useState(start);
  if (start !== shownStart) {
    setShownStart(start);
    setCard(firstCard());
  }

  // Retake on paper (§2.7): this walk's photos are watched until their edge check is in
  const watching = useRef(new Map<string, Shot>());
  const offered = useRef<string[]>([]);
  const [tip, setTip] = useState<{ shot: Shot; photo: string; blend: Blend; on: string }>();
  const cardKey = card.kind === "shot" ? card.shot.id : card.kind;
  // The line goes at the next shot
  useEffect(() => setTip((t) => (t && t.on !== cardKey ? undefined : t)), [cardKey]);
  const [looked, lookAgain] = useState(0);
  useEffect(() => {
    if (!watching.current.size) return;
    const timer = setTimeout(async () => {
      for (const [photo, shot] of [...watching.current]) {
        try {
          const info = (await (await request(`/api/images/${photo}`)).json()) as { edge_check?: EdgeCheck | null; versions?: string[] };
          // Not cut out yet: looked at again on the next round
          if (!info.edge_check && !(info.versions ?? []).includes("nobg")) continue;
          watching.current.delete(photo);
          const blend = blendOf(info.edge_check);
          // Only for the photo still on that shot
          if (photoFor(latest.current, shot.id) !== photo) continue;
          if (!mayOffer({ blend, screenOn: shot.screen_on, offered: offered.current, shotId: shot.id })) continue;
          offered.current.push(shot.id);
          setTip({ shot, photo, blend: blend!, on: cardKeyRef.current });
        } catch {
          watching.current.delete(photo);
        }
      }
      lookAgain((n) => n + 1);
    }, 4000);
    return () => clearTimeout(timer);
  }, [looked, item]);
  const cardKeyRef = useRef(cardKey);
  cardKeyRef.current = cardKey;

  /** After a photo or a skip: the next open shot; skipped ones once, at the end; then wear. */
  const advance = (done: Set<string>, skip: Set<string>) => {
    first.current = false;
    const open = walk.filter((s) => !done.has(s.id) && !taken(s.id));
    const next = open.find((s) => !skip.has(s.id));
    if (next) return setCard({ kind: "shot", shot: next });
    const left = open.filter((s) => skip.has(s.id));
    if (left.length && !askedSkipped) {
      setAskedSkipped(true);
      return setCard({ kind: "skipped", shots: left });
    }
    setCard({ kind: "wear" });
  };

  const shoot = () => input.current?.click();
  const onFile = (file: File, asScreenshot = false) => {
    const wear = card.kind === "wear";
    const shot = card.kind === "shot" ? card.shot : wearShot(item.category);
    // A new photo of a shot takes the place of the one that didn't upload
    if (!wear) setUnsent((u) => u.filter((x) => x.shot.id !== shot.id));
    void send({ shot, file, asScreenshot, index: wear ? nextWearIndex.current++ : undefined, before: wear ? [] : onShot(item, shot.id) });
    if (!wear) advance(new Set([shot.id]), skipped);
  };
  const sendAgain = (photo: Unsent) => {
    setUnsent((u) => u.filter((x) => x !== photo));
    void send(photo, true);
  };
  // Every way out (×, Done for now, That's all, No visible wear, and Back from the item page) asks first while
  // photos didn't upload: never dropped silently
  const [asking, setAsking] = useState<() => void>();
  const exit = (go: () => void) => (unsent.length ? setAsking(() => go) : go());
  const leaveAsk = leaving ?? (asking && { onStay: () => setAsking(undefined), onLeave: () => { const go = asking; setAsking(undefined); go(); } });
  const stayAndSend = () => {
    unsent.forEach(sendAgain);
    leaveAsk?.onStay();
  };
  const send = async (photo: Photo, again = false) => {
    const { shot, file, asScreenshot, index } = photo;
    const wear = isWear(shot);
    const url = URL.createObjectURL(file);
    setPending((p) => [...p, { shotId: shot.id, url }]);
    if (wear) setCloseUps((n) => n + 1);
    try {
      const old = photo.before[0];
      let image: string | undefined;
      try {
        if (again) {
          // The first try may have arrived with only its answer lost: a photo on the shot that wasn't there before
          const now = await getItem(item.id);
          onItem(now);
          image = onShot(now, shot.id).find((id) => (wear ? now.shots[id].shot_index === index : !photo.before.includes(id)));
        }
        image ??= (await uploadShot(item.id, file, { id: shot.id, index, keepBackground: shot.keep_background, screenshot: asScreenshot })).image_id;
      } catch (err) {
        if (wear) setCloseUps((n) => n - 1);
        if (canSendAgain(err)) setUnsent((u) => [...u, { ...photo, why: whyNot(err), told: false }]);
        else setProblem(`${shotName(shot)} didn't upload. ${whyNot(err)}`);
        return;
      }
      // From here the photo is on the server, whatever happens to the calls after it
      sentOne();
      // Cut out, so its edge check will come: watched for Retake on paper (not screens, sizes or close-ups)
      if (!wear && !asScreenshot && !shot.keep_background && !shot.screen_on) {
        watching.current.set(image, shot);
        lookAgain((n) => n + 1);
      }
      let gone: string | undefined;
      try {
        // Retake: the new photo takes the old one's place; Undo for 5 s
        if (old) {
          // The main photo's retake stays main: first in the order before the old one goes
          if (old === latest.current.photo_ids[0]) {
            const fresh = await getItem(item.id);
            await patchItem(fresh, { photo_ids: [image, ...fresh.photo_ids.filter((id) => id !== image)] }).catch(() => undefined);
          }
          await deleteItemPhoto(item.id, old);
          gone = old;
          setReplaced({ old, now: image });
        }
        await refresh();
      } catch {
        // The item couldn't be read again: shown as it will be, and read at the next chance
        const was = latest.current;
        onItem({ ...was, photo_ids: [...was.photo_ids.filter((id) => id !== image && id !== gone), image], shots: { ...was.shots, [image]: { shot_id: shot.id, shot_index: index ?? null } } });
      }
    } finally {
      setPending((p) => p.filter((x) => x.url !== url));
      URL.revokeObjectURL(url);
    }
  };
  useEffect(() => {
    if (!replaced) return;
    const timer = setTimeout(() => setReplaced(undefined), 5000);
    return () => clearTimeout(timer);
  }, [replaced]);
  const undoReplace = async () => {
    if (!replaced) return;
    setReplaced(undefined);
    try {
      await restoreItemPhoto(item.id, replaced.old);
      // The main photo's retake undone: the old one leads again
      const fresh = await getItem(item.id);
      if (fresh.photo_ids[0] === replaced.now) await patchItem(fresh, { photo_ids: [replaced.old, ...fresh.photo_ids.filter((id) => id !== replaced.old)] });
      await deleteItemPhoto(item.id, replaced.now);
      await refresh();
    } catch {
      setProblem("Too late to bring the earlier photo back.");
    }
  };

  const skip = (shot: Shot) => {
    const next = new Set(skipped).add(shot.id);
    setSkipped(next);
    advance(new Set(), next);
  };

  /** A new category: every placed photo but the main one goes to Other photos (shot ids belong to one list). */
  const changeCategory = async (category: string | null) => {
    setPicking(false);
    if (category === item.category) return;
    const before = { category: item.category, shots: item.shots };
    try {
      let now = await patchItem(item, { category });
      const main = item.photo_ids[0];
      const loose = item.photo_ids.filter((id) => id !== main && item.shots[id]?.shot_id);
      for (const id of loose) now = await patchItemPhoto(item.id, id, { shot_id: null });
      // The main photo is the new list's first shot
      if (main) now = await patchItemPhoto(item.id, main, { shot_id: listFor(category)[0].id });
      onItem(now);
      if (loose.length) setMoved(before);
      setSkipped(new Set());
      const next = nextShot(now);
      setCard(next?.kind === "shot" ? next : { kind: "wear" });
    } catch {
      setProblem("The category couldn't be changed. Try again.");
    }
  };
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(undefined), 8000);
    return () => clearTimeout(timer);
  }, [moved]);
  const undoMove = async () => {
    if (!moved) return;
    const back = moved;
    setMoved(undefined);
    try {
      // The server can't set a category back to none: "Something else" is the same general list
      let now = await patchItem(latest.current, { category: back.category ?? "other" });
      for (const id of now.photo_ids) {
        const was = back.shots[id] ?? { shot_id: null, shot_index: null };
        const is = now.shots[id] ?? { shot_id: null, shot_index: null };
        if (was.shot_id !== is.shot_id || was.shot_index !== is.shot_index) now = await patchItemPhoto(item.id, id, { shot_id: was.shot_id, shot_index: was.shot_index });
      }
      onItem(now);
      setSkipped(new Set());
      const next = nextShot(now);
      setCard(next?.kind === "shot" ? next : { kind: "wear" });
    } catch {
      setProblem("That couldn't be undone. Place the photos again from the item page.");
    }
  };

  const { done, total } = progress(item);
  const shown = Math.min(total, done + pending.filter((p) => walk.some((s) => s.id === p.shotId && !photoFor(item, s.id))).length);
  const current = card.kind === "shot" ? card.shot : undefined;
  const announce = current ? `Shot ${walk.indexOf(current) + 1} of ${walk.length}, ${current.title}. ${current.required ? "Required." : "Optional."}` : card.kind === "wear" ? "Any wear to show?" : "";
  // On the shot's own card, the photo that didn't upload; elsewhere, a line naming it until an upload works
  const unsentHere = unsent.find((u) => u.shot.id === current?.id);
  const unsentLine = unsent.findLast((u) => u !== unsentHere && (!u.told || (card.kind === "wear" && isWear(u.shot))));
  const strip = useRef<HTMLOListElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [card]);

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-paper">
      {leaveAsk && (
        <div role="alertdialog" aria-modal="true" aria-labelledby="walk-leaving" className="fixed inset-0 z-50 grid place-items-end desk:place-items-center bg-black/50 p-3"
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); leaveAsk.onStay(); } }}>
          <div className="w-full max-w-md rounded-sheet bg-panel p-4 space-y-3 shadow-float">
            <p id="walk-leaving" className="font-semibold">{unsent.length === 1 ? "1 photo didn't upload." : `${unsent.length} photos didn't upload.`} Leave without {unsent.length === 1 ? "it" : "them"}?</p>
            <div className="flex gap-2">
              <Button kind="primary" className="flex-1 min-h-11" autoFocus onClick={stayAndSend}>Stay and try again</Button>
              <Button className="flex-1 min-h-11" onClick={leaveAsk.onLeave}>Leave</Button>
            </div>
          </div>
        </div>
      )}
      <header className="bg-panel border-b px-2 pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-2 min-h-14">
          <button type="button" aria-label="Close" onClick={() => exit(onClose)} className="size-11 grid place-items-center rounded-control text-2xl leading-none outline-none focus-visible:ring-2 ring-accent">×</button>
          <div className="flex-1 min-w-0">
            <p className="truncate font-semibold">{item.title || categoryLabel(item.category)}</p>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted tabular-nums">{shown} of {total}</span>
              <span aria-hidden="true" className="flex-1 flex gap-0.5 max-w-48">
                {walk.map((s, i) => <span key={s.id} className={`h-1 flex-1 rounded-full ${i < shown ? "bg-accent" : "bg-line"}`} />)}
              </span>
            </div>
          </div>
        </div>
        {/* Any shot, in any order */}
        <ol ref={strip} aria-label="Shots" className="flex gap-1.5 overflow-x-auto pt-1 pb-2 -mx-2 px-2 [scrollbar-width:none]">
          {walk.map((s) => {
            const photo = photoFor(item, s.id);
            const wait = pending.find((p) => p.shotId === s.id);
            const lost = !wait && unsent.some((u) => u.shot.id === s.id);
            const isSkipped = skipped.has(s.id) && !photo && !wait && !lost;
            const here = current?.id === s.id;
            return (
              <li key={s.id} className="shrink-0">
                <button type="button" aria-current={here ? "step" : undefined} aria-label={`${s.title}${lost ? ", not sent" : photo || wait ? ", done" : isSkipped ? ", skipped" : ""}`}
                  onClick={() => setCard({ kind: "shot", shot: s })}
                  className={`relative h-11 min-w-11 rounded-full flex items-center gap-1 text-sm whitespace-nowrap outline-none focus-visible:ring-2 ring-accent ${photo || wait ? "p-0.5 pr-2" : "px-3"} ${here ? "ring-2 ring-accent" : ""} ${isSkipped ? "border border-dashed border-control text-muted" : lost ? "bg-panel border border-warn text-warn" : photo || wait ? "bg-accent-soft" : "bg-panel border"}`}>
                  {photo || wait ? (
                    <>
                      <img src={wait?.url ?? photoUrl(photo!, { preview: true })} alt="" className={`size-10 rounded-full object-cover ${wait ? "opacity-60" : ""}`} />
                      {lost ? <Icon name="warn" className="size-5 text-warn" /> : <span aria-hidden="true">{wait ? "…" : "✓"}</span>}
                    </>
                  ) : lost ? <>{s.chip}<Icon name="warn" className="size-5 text-warn" /></> : isSkipped ? "Skipped" : s.chip}
                </button>
              </li>
            );
          })}
        </ol>
      </header>
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>

      <main className="flex-1 overflow-y-auto p-4 desk:w-full desk:max-w-xl desk:mx-auto desk:pt-10 land:grid land:grid-cols-2 land:gap-6 land:items-start">
        {card.kind === "shot" && (
          <section className="space-y-2" aria-label="Shot">
            {first.current && (
              <button type="button" onClick={() => setPicking(true)} className="min-h-11 rounded-full bg-panel border border-control px-3 text-sm outline-none focus-visible:ring-2 ring-accent">
                {categoryLabel(item.category)} · <span className="text-accent font-semibold">Change</span>
              </button>
            )}
            <div className="flex gap-3 items-start">
              <AngleDrawing angle={card.shot.angle} />
              <div className="min-w-0">
                <p className="text-sm text-muted">{kicker(item, card.shot)}</p>
                <h2 className="text-[22px] font-bold leading-tight">{card.shot.title}</h2>
              </div>
            </div>
            <p className="text-[15px]">{card.shot.prompt ?? card.shot.hint}</p>
            {/* Right under the hint, so it's on the first screen of a phone held sideways */}
            {card.shot.shows_it_works && (
              <button type="button" className="min-h-11 rounded-control text-[15px] text-accent font-medium underline underline-offset-2 outline-none focus-visible:ring-2 ring-accent" onClick={() => setHowTo(true)}>How do I open this screen?</button>
            )}
            {card.shot.label === "S" && card.shot.why && <p className="text-sm text-muted">{card.shot.why}.</p>}
            {card.shot.sensitive && <p className="text-sm">We'll cover the serial number for you.</p>}
            {card.shot.screen_on && <p className="text-sm text-warn">{card.shot.shows_it_works ? PRIVACY_WORKS : PRIVACY}</p>}
            {first.current && <p className="text-sm text-muted">{LIGHT}</p>}
            {tip && <RetakeLine tip={tip} onRetake={() => { setTip(undefined); setCard({ kind: "shot", shot: tip.shot }); }} />}
          </section>
        )}
        {card.kind === "wear" && (
          <section className="space-y-2" aria-label="Wear">
            <AngleDrawing angle="closeup" />
            <h2 className="text-[22px] font-bold">{closeUps ? `Close-up ${closeUps + 1}` : "Any wear to show?"}</h2>
            <p className="text-[15px]">{wearShot(item.category).hint}</p>
          </section>
        )}
        {card.kind === "skipped" && (
          <section className="space-y-2" aria-label="Skipped shots">
            <h2 className="text-[19px] font-bold">{card.shots.length} shot{card.shots.length === 1 ? "" : "s"} skipped: {card.shots.map((s) => s.title).join(", ")}</h2>
          </section>
        )}

        <div className="mt-6 land:mt-0 space-y-2">
          {problem && <p role="alert" className="text-sm text-warn">{problem}</p>}
          {unsentLine && (
            <p role="alert" className="flex items-center gap-2 text-sm text-warn">
              <span>{shotName(unsentLine.shot)} didn't upload. {unsentLine.why}</span>
              <button type="button" className="min-h-11 min-w-11 shrink-0 rounded-control font-semibold underline outline-none focus-visible:ring-2 ring-accent" onClick={() => sendAgain(unsentLine)}>Try again</button>
            </p>
          )}
          {replaced && (
            <p role="status" className="flex items-center gap-2 text-sm">Replaced · <button type="button" className="min-h-11 min-w-11 rounded-control font-semibold underline outline-none focus-visible:ring-2 ring-accent" onClick={() => void undoReplace()}>Undo</button></p>
          )}
          {moved && (
            <p role="status" className="flex items-center gap-2 text-sm">Photos moved to Other photos · <button type="button" className="min-h-11 min-w-11 rounded-control font-semibold underline outline-none focus-visible:ring-2 ring-accent" onClick={() => void undoMove()}>Undo</button></p>
          )}
          {card.kind === "shot" && (
            <>
              {unsentHere && (
                <>
                  <p className="text-sm text-warn">This photo didn't upload. {unsentHere.why}</p>
                  <Button kind="primary" className="w-full min-h-14 text-[17px]" onClick={() => { sendAgain(unsentHere); advance(new Set([card.shot.id]), skipped); }}>Try again</Button>
                </>
              )}
              <Button kind={unsentHere ? undefined : "primary"} icon="camera" className="w-full min-h-14 text-[17px]" aria-label={`Take photo: ${card.shot.title}`} onClick={shoot}>Take photo: {card.shot.title}</Button>
              <div className="flex gap-2">
                <Button className="flex-1 min-h-11" onClick={() => skip(card.shot)}>{card.shot.required ? "Skip shot" : "Skip, it's optional"}</Button>
                <Button className="flex-1 min-h-11" onClick={() => exit(onClose)}>Done for now</Button>
              </div>
            </>
          )}
          {card.kind === "wear" && (
            <>
              <Button kind="primary" icon="camera" className="w-full min-h-14 text-[17px]" onClick={shoot}>{closeUps ? "Another" : "Take a close-up"}</Button>
              <Button className="w-full min-h-11" onClick={() => exit(async () => {
                if (!closeUps) {
                  try {
                    onItem(await setNoWear(latest.current, true));
                  } catch {
                    return setProblem("That couldn't be saved. Try again.");
                  }
                }
                onClose();
              })}>{closeUps ? "That's all" : "No visible wear"}</Button>
            </>
          )}
          {card.kind === "skipped" && (
            <div className="flex gap-2">
              <Button kind="primary" className="flex-1 min-h-11" onClick={() => {
                // Walked in order now; not asked about again
                setSkipped(new Set());
                setCard({ kind: "shot", shot: card.shots[0] });
              }}>Take them</Button>
              <Button className="flex-1 min-h-11" onClick={() => setCard({ kind: "wear" })}>Done</Button>
            </div>
          )}
        </div>
      </main>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) onFile(file);
      }} />
      {/* A screenshot from the phone's own pictures, for screens */}
      <input ref={screenshot} type="file" accept="image/*" hidden onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) onFile(file, true);
      }} />
      {howTo && card.kind === "shot" && (
        <HowToSheet itemId={item.id} shot={card.shot} onClose={() => setHowTo(false)}
          onPhoto={() => { setHowTo(false); shoot(); }} onScreenshot={() => { setHowTo(false); screenshot.current?.click(); }} />
      )}
      {picking && <CategoryPicker onPick={(c) => void changeCategory(c)} onClose={() => setPicking(false)} />}
    </div>
  );
}

/** A muted line, not a card: no Keep button; the link goes back to that shot and the retake replaces its photo. */
function RetakeLine({ tip, onRetake }: { tip: { shot: Shot; photo: string; blend: Blend }; onRetake: () => void }) {
  const text = retakeText(tip.shot.title, tip.blend);
  return (
    <p className="flex items-center gap-2 text-sm text-muted">
      <img src={photoUrl(tip.photo, { preview: true })} alt="" className="size-10 shrink-0 rounded-control object-cover" />
      <span>
        {text.lead}{" "}
        <button type="button" className="min-h-11 rounded-control font-semibold text-accent underline underline-offset-2 outline-none focus-visible:ring-2 ring-accent" onClick={onRetake}>{text.link}</button>
        {text.tail}
      </span>
    </p>
  );
}
