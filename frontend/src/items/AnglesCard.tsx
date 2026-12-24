import { useRef, useState } from "react";
import { Button } from "../studio/ui";
import { getItem, uploadShot } from "./api";
import { angleCard, nextLine, nextTitle } from "./angles";
import { canSendAgain, whyNot } from "./problems";
import { progress, type Item } from "./shots";

/**
 * One card above the listing's questions while the first cutout runs: [Take it] opens the camera on the next
 * shot of the walk. Back from the camera, a quiet "✓ Back added" and the next shot; after the last, what's done
 * and what's missing. Only for a photo in an item, so only with Items on.
 */
export function AnglesCard({ item, onItem, onClose }: { item: Item; onItem: (item: Item) => void; onClose: () => void }) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [only, setOnly] = useState<string[]>();
  const [added, setAdded] = useState<string>();
  const [sending, setSending] = useState<string[]>([]);
  const [problem, setProblem] = useState<string>();
  const [first, setFirst] = useState(true);
  const input = useRef<HTMLInputElement>(null);

  // A shot being sent counts as taken, so the card moves on at once
  const shown: Item = {
    ...item,
    photo_ids: [...item.photo_ids, ...sending.map((id) => `sending:${id}`)],
    shots: { ...item.shots, ...Object.fromEntries(sending.map((id) => [`sending:${id}`, { shot_id: id, shot_index: null }])) },
  };
  const card = angleCard(shown, skipped, only);
  const { done: doneCount, total } = progress(shown);

  const send = async (file: File) => {
    if (card.kind !== "next") return;
    const { shot } = card;
    setFirst(false);
    setProblem(undefined);
    setSending((s) => [...s, shot.id]);
    try {
      await uploadShot(item.id, file, { id: shot.id, keepBackground: shot.keep_background });
      const now = await getItem(item.id).catch(() => undefined);
      if (now) onItem(now);
      setAdded(`\u2713 ${shot.title} added.`);
    } catch (err) {
      setProblem(`${shot.title} didn't upload. ${whyNot(err)}${canSendAgain(err) ? " Take it again." : ""}`);
    } finally {
      setSending((s) => s.filter((id) => id !== shot.id));
    }
  };

  // Nothing taken here, and nothing to take: no card
  if (card.kind === "summary" && first && card.missing.length === 0) return null;
  if (card.kind === "summary") {
    const { done, missing } = card;
    return (
      <section aria-label="Angles" data-angles="summary" className="mx-4 lg:mx-0 my-2 rounded-card border bg-panel p-4 space-y-2">
        <p className="font-semibold">{done.length} of {total} shots</p>
        <p className="text-sm text-muted">Buyers look for these. Missing ones are optional.</p>
        <ul className="space-y-1 text-sm">
          {done.map((s) => <li key={s.id}><span aria-hidden="true">✓ </span>{s.title}</li>)}
          {missing.map((s) => <li key={s.id}><span aria-hidden="true">○ </span>{s.title} · <span className="font-semibold">Missing</span></li>)}
        </ul>
        <div className="flex gap-2 pt-1">
          {missing.length > 0 && <Button kind="primary" className="flex-1 min-h-11" onClick={() => { setSkipped(new Set()); setOnly(missing.map((s) => s.id)); setFirst(false); }}>Take the {missing.length} missing</Button>}
          <Button className="flex-1 min-h-11" onClick={onClose}>Done for now</Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Angles" data-angles="next" className="mx-4 lg:mx-0 my-2 rounded-card border bg-panel p-4">
      {added && <p role="status" className="text-sm text-muted mb-1">{added} {doneCount} of {total}</p>}
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="font-semibold">{nextTitle(card)}</p>
          <p className="text-sm text-muted">{nextLine(card, first)}</p>
        </div>
        <Button kind="primary" className="shrink-0 min-h-11" onClick={() => input.current?.click()}>Take it</Button>
      </div>
      {!first && (
        <button type="button" className="min-h-11 text-sm underline underline-offset-2 rounded outline-none focus-visible:ring-2 ring-accent"
          onClick={() => { setFirst(false); setSkipped((s) => new Set(s).add(card.shot.id)); }}>Skip this one</button>
      )}
      {problem && <p role="alert" className="text-sm text-warn mt-1">{problem}</p>}
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void send(file);
      }} />
    </section>
  );
}
