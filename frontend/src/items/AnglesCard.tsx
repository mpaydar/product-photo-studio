import { useEffect, useRef, useState } from "react";
import { request } from "../lib/http";
import { photoUrl } from "../studio/server";
import { Button } from "../studio/ui";
import { deleteItemPhoto, getItem, patchItemPhoto, uploadShot } from "./api";
import { angleCard, nextLine, nextTitle } from "./angles";
import { blendOf, mayOffer, retakeText, type Blend, type EdgeCheck } from "./contrast";
import { PRIVACY, PRIVACY_WORKS } from "./privacy";
import { canSendAgain, whyNot } from "./problems";
import { isLabelShot, LABEL_LINE, photoFor, progress, walkFor, type Item, type Shot } from "./shots";

/** Angles were taken from the card for this item: the next time it opens, the card starts as the summary. */
const startedKey = (itemId: string) => `studio.angles.${itemId}`;
const wasStarted = (itemId: string) => {
  try {
    return localStorage.getItem(startedKey(itemId)) !== null;
  } catch {
    return false;
  }
};

/**
 * One card above the listing's questions while the first cutout runs: [Take it] opens the camera on the next
 * shot of the walk. Back from the camera, a quiet "✓ Back added" and the next shot; after the last, what's done
 * and what's missing, which is also what shows when the item is opened again. Only for a photo in an item, so
 * only with Items on. The walk's rules: the screen privacy line, and the pale and dark retake lines.
 */
export function AnglesCard({ item, onItem, onClose, summaryOnly = false }: {
  item: Item;
  onItem: (item: Item) => void;
  onClose: () => void;
  /** Away from the listing's questions: only the summary, when the item is opened again. */
  summaryOnly?: boolean;
}) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [only, setOnly] = useState<string[]>();
  const [added, setAdded] = useState<string>();
  const [sending, setSending] = useState<string[]>([]);
  const [problem, setProblem] = useState<string>();
  const [first, setFirst] = useState(true);
  const [reopened, setReopened] = useState(() => wasStarted(item.id));
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(item);
  latest.current = item;

  // A shot being sent counts as taken, so the card moves on at once
  const shown: Item = {
    ...item,
    photo_ids: [...item.photo_ids, ...sending.map((id) => `sending:${id}`)],
    shots: { ...item.shots, ...Object.fromEntries(sending.map((id) => [`sending:${id}`, { shot_id: id, shot_index: null }])) },
  };
  const card = reopened ? angleCard(shown, new Set(walkFor(item.category).map((s) => s.id))) : angleCard(shown, skipped, only);
  const { done: doneCount, total } = progress(shown);

  // Retake on paper or on a dark cloth (the walk's §2.7): this card's photos are watched until their edge check is in
  const watching = useRef(new Map<string, Shot>());
  const offered = useRef<string[]>([]);
  const [tip, setTip] = useState<{ shot: Shot; photo: string; blend: Blend }>();
  const [retake, setRetake] = useState<{ shot: Shot; old: string }>();
  const [looked, lookAgain] = useState(0);
  useEffect(() => {
    if (!watching.current.size) return;
    const timer = setTimeout(async () => {
      for (const [photo, shot] of [...watching.current]) {
        try {
          const info = (await (await request(`/api/images/${photo}`)).json()) as { edge_check?: EdgeCheck | null; versions?: string[] };
          if (!info.edge_check && !(info.versions ?? []).includes("nobg")) continue;
          watching.current.delete(photo);
          const blend = blendOf(info.edge_check);
          if (photoFor(latest.current, shot.id) !== photo) continue;
          if (!mayOffer({ blend, screenOn: shot.screen_on, offered: offered.current, shotId: shot.id })) continue;
          offered.current.push(shot.id);
          setTip({ shot, photo, blend: blend! });
        } catch {
          watching.current.delete(photo);
        }
      }
      lookAgain((n) => n + 1);
    }, 4000);
    return () => clearTimeout(timer);
  }, [looked, item]);

  const send = async (file: File) => {
    const again = retake;
    setRetake(undefined);
    const shot = again?.shot ?? (card.kind === "next" ? card.shot : undefined);
    if (!shot) return;
    setFirst(false);
    setProblem(undefined);
    if (again) setTip(undefined);
    else setSending((s) => [...s, shot.id]);
    try {
      // The main photo of an item with no shots placed is its first shot, so the card never asks for it again
      const main = item.photo_ids[0];
      if (main && !item.shots[main]?.shot_id) await patchItemPhoto(item.id, main, { shot_id: walkFor(item.category)[0].id }).catch(() => undefined);
      const { image_id: image } = await uploadShot(item.id, file, { id: shot.id, keepBackground: shot.keep_background });
      try {
        localStorage.setItem(startedKey(item.id), "1");
      } catch {
        // Private mode: the summary just won't come back by itself
      }
      if (!shot.keep_background && !shot.screen_on) {
        watching.current.set(image, shot);
        lookAgain((n) => n + 1);
      }
      // A retake takes the old photo's place
      if (again) await deleteItemPhoto(item.id, again.old).catch(() => undefined);
      const now = await getItem(item.id).catch(() => undefined);
      if (now) onItem(now);
      setAdded(`\u2713 ${shot.title} ${again ? "taken again" : "added"}.`);
    } catch (err) {
      setProblem(`${shot.title} didn't upload. ${whyNot(err)}${canSendAgain(err) ? " Take it again." : ""}`);
    } finally {
      if (!again) setSending((s) => s.filter((id) => id !== shot.id));
    }
  };
  const camera = () => input.current?.click();

  const retakeLine = tip && (() => {
    const text = retakeText(tip.shot.title, tip.blend);
    return (
      <p data-angles-retake className="flex items-center gap-2 text-sm text-muted mb-2">
        <img src={photoUrl(tip.photo, { preview: true })} alt="" className="size-10 shrink-0 rounded-control object-cover" />
        <span>
          {text.lead}{" "}
          <button type="button" className="min-h-11 rounded-control font-semibold text-accent underline underline-offset-2 outline-none focus-visible:ring-2 ring-accent"
            onClick={() => { setRetake({ shot: tip.shot, old: tip.photo }); camera(); }}>{text.link}</button>
          {text.tail}
        </span>
      </p>
    );
  })();
  const fileInput = (
    <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) void send(file);
      else setRetake(undefined);
    }} />
  );

  if (summaryOnly && !(reopened && card.kind === "summary")) return null;
  // Nothing taken here, and nothing to take: no card
  if (card.kind === "summary" && first && !reopened && card.missing.length === 0) return null;
  if (card.kind === "summary") {
    const { done, missing } = card;
    return (
      <section aria-label="Angles" data-angles="summary" className="mx-4 lg:mx-0 my-2 rounded-card border bg-panel p-4 space-y-2">
        {retakeLine}
        <p className="font-semibold">{done.length} of {total} shots</p>
        <p className="text-sm text-muted">Buyers look for these. Missing ones are optional.</p>
        <ul className="space-y-1 text-sm">
          {done.map((s) => <li key={s.id}><span aria-hidden="true">✓ </span>{s.title}</li>)}
          {missing.map((s) => <li key={s.id}><span aria-hidden="true">○ </span>{s.title} · <span className="font-semibold">Missing</span></li>)}
        </ul>
        <div className="flex gap-2 pt-1">
          {missing.length > 0 && <Button kind="primary" className="flex-1 min-h-11" onClick={() => { setReopened(false); setSkipped(new Set()); setOnly(missing.map((s) => s.id)); setFirst(false); }}>Take the {missing.length} missing</Button>}
          <Button className="flex-1 min-h-11" onClick={onClose}>Done for now</Button>
        </div>
        {fileInput}
      </section>
    );
  }

  return (
    <section aria-label="Angles" data-angles="next" className="mx-4 lg:mx-0 my-2 rounded-card border bg-panel p-4">
      {added && <p role="status" className="text-sm text-muted mb-1">{added} {doneCount} of {total}</p>}
      {retakeLine}
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="font-semibold">{nextTitle(card)}</p>
          <p className="text-sm text-muted">{nextLine(card, first)}</p>
        </div>
        <Button kind="primary" className="shrink-0 min-h-11" onClick={camera}>Take it</Button>
      </div>
      {/* Privacy before the photo: buyers can read what's on a screen */}
      {card.shot.screen_on && <p data-angles-privacy className="text-sm text-warn mt-2">{card.shot.shows_it_works ? PRIVACY_WORKS : PRIVACY}</p>}
      {isLabelShot(card.shot) && <p data-angles-label className="text-sm mt-2">{LABEL_LINE}</p>}
      <div className="flex items-center justify-between gap-2">
        {!first ? (
          <button type="button" className="min-h-11 text-sm underline underline-offset-2 rounded outline-none focus-visible:ring-2 ring-accent"
            onClick={() => { setFirst(false); setSkipped((s) => new Set(s).add(card.shot.id)); }}>Skip this one</button>
        ) : <span />}
        <button type="button" className="min-h-11 px-2 text-sm rounded outline-none focus-visible:ring-2 ring-accent" onClick={onClose}>Not now ×</button>
      </div>
      {problem && <p role="alert" className="text-sm text-warn mt-1">{problem}</p>}
      {fileInput}
    </section>
  );
}
