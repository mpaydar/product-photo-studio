import { useEffect, useState, type ReactNode } from "react";
import { usePhotos, type StudioPhoto } from "../studio/photos";
import { progressLine } from "../studio/progress";
import { ProgressBar } from "../studio/ProgressBar";
import { photoUrl } from "../studio/server";
import { Button, Chip } from "../studio/ui";
import {
  BRANDS, CARDS, categoryName, categoryOfGuess, CONDITIONS, firstCard, INCLUDED, nextCard, MAIN_CATEGORIES, MORE_CATEGORIES, ONLY_ITEM, readiness, TESTED,
  type Category, type Listing,
} from "./listing";
import { FIELD } from "./field";
import { useListings, type ListingChanges } from "./listings";
import { cardWithWords, leftCard, useTyped } from "./typed";

/**
 * Quick listing cards, while the first cutout runs: one question at a time, one tap each, never waiting for the
 * guess, never interrupted. Every answer is saved as it's tapped.
 */
export function Cards({ photo, variant, onLeave, onFinish }: {
  photo: StudioPhoto;
  /** "screen" on a phone: the photo is a chip above the card. "panel" on a computer: the photo stays in view. */
  variant: "screen" | "panel";
  /** The cards are closed (done or Not now), or the seller tapped the photo chip. */
  onLeave: () => void;
  /** The last card was answered: time to show the draft. */
  onFinish: () => void;
}) {
  const { answer, close, setAsking } = useListings();
  const listing = useListings((s) => s.entries[photo.key]?.listing);
  // The guess counts only if it is already there when the first card shows; a later one only tags a chip
  const [askGuess] = useState(() => (categoryOfGuess(photo.guess) && !listing?.category ? categoryOfGuess(photo.guess) : null));
  const [step, setStep] = useState(() => {
    const waiting = cardWithWords(photo.key);
    return waiting ? CARDS.indexOf(waiting) : firstCard(listing);
  });
  const [note, setNote] = useState<string>();
  const askStop = useListings((s) => s.askStopFor === photo.key);
  if (!listing) return null;
  const card = CARDS[step];
  const percent = readiness(listing, photo.status === "ready" && !!photo.cutoutRevision);

  const save = (changes: ListingChanges, done = true) => {
    const cards_done = done && card && !listing.cards_done.includes(card) ? [...listing.cards_done, card] : listing.cards_done;
    answer(photo.key, photo.imageId, { ...changes, cards_done });
    if (done && card) leftCard(photo.key, card);
    if (done) next({ ...listing, ...changes, cards_done });
  };
  // Past what's answered already, when the seller came back for the rest
  const next = (answered: Listing) => {
    setNote(undefined);
    const following = nextCard(answered, step);
    if (following === undefined) finish(false);
    else setStep(following);
  };
  const finish = (notNow: boolean) => {
    if (close(photo.key, photo.imageId, notNow)) return; // the question shows next, from the store
    if (notNow) onLeave();
    else onFinish();
  };

  if (askStop) {
    return (
      <Frame variant={variant} photo={photo} percent={percent} onChip={onLeave} footer={null}>
        <p className="text-[19px] font-semibold">Stop asking about the item while photos process?</p>
        <p className="text-sm text-muted">You can turn it back on in any photo's listing draft.</p>
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" onClick={() => { setAsking(false); onLeave(); }}>Stop asking</Button>
          <Button onClick={() => { setAsking(true); onLeave(); }}>Keep asking</Button>
        </div>
      </Frame>
    );
  }

  const footer = (
    <div className="flex items-center justify-between gap-2">
      <Button kind="quiet" disabled={step === 0} onClick={() => { setNote(undefined); setStep(Math.max(0, step - 1)); }}>‹ Back</Button>
      <Button kind="quiet" onClick={() => finish(true)}>Not now ×</Button>
    </div>
  );

  return (
    <Frame variant={variant} photo={photo} percent={percent} onChip={onLeave} footer={footer}>
      <div className="flex items-center justify-between">
        <span className="text-sm text-muted">{step + 1} of {CARDS.length}</span>
        <Button kind="quiet" className="text-sm! -mr-3" onClick={() => save({})}>Skip ›</Button>
      </div>
      {note && <p role="status" className="text-sm text-warn">{note}</p>}
      <div key={`${card}-${askGuess && card === "what" ? listing.guess_confirmed : ""}`} className="card-in space-y-4">
        {card === "what" && (askGuess && listing.guess_confirmed === null
          ? <GuessCard category={askGuess} onYes={() => save({ category: askGuess, guess_label: photo.guess ?? null, guess_confirmed: true })}
              onNo={() => answer(photo.key, photo.imageId, { guess_label: photo.guess ?? null, guess_confirmed: false })} />
          : <WhatCard photoKey={photo.key} listing={listing} guess={categoryOfGuess(photo.guess)} onPick={(category, other) => save({ category, category_other: other ?? null, guess_label: photo.guess ?? null, guess_confirmed: photo.guess ? category === categoryOfGuess(photo.guess) : null })} />)}
        {card === "brand" && <BrandCard photoKey={photo.key} listing={listing} onBrand={(brand) => save({ brand }, false)} onModel={(model) => save({ model })} />}
        {card === "condition" && (
          <Question title="What condition?">
            {CONDITIONS.map((c) => <Answer key={c.value} chosen={listing.condition === c.value} onClick={() => save({ condition: c.value })}>{c.label}</Answer>)}
          </Question>
        )}
        {card === "tested" && <TestedCard photoKey={photo.key} listing={listing} onAnswer={(changes, done) => {
          save(changes, done);
          // "Doesn't work" can't sit beside "used, good": it becomes for parts, and the seller is told
          if (changes.tested === "no") setNote("Marked as for parts, so buyers know.");
        }} />}
        {card === "included" && <IncludedCard listing={listing} onChange={(included) => save({ included }, false)} onDone={() => save({})} />}
      </div>
    </Frame>
  );
}

function Frame({ variant, photo, percent, onChip, footer, children }: {
  variant: "screen" | "panel"; photo: StudioPhoto; percent: number; onChip: () => void; footer: ReactNode; children: ReactNode;
}) {
  const meter = (
    <div className="space-y-1.5">
      <div className="flex items-center gap-3">
        <span className="text-sm font-semibold whitespace-nowrap">{percent === 100 ? "Listing ready to copy" : `Listing ${percent}% ready`}</span>
        <span aria-hidden className="flex-1 h-1.5 rounded-full bg-ink/10 overflow-hidden">
          <span className="block h-full rounded-full bg-accent transition-[width] duration-300 ease-out" style={{ width: `${percent}%` }} />
        </span>
      </div>
      {footer}
    </div>
  );
  if (variant === "panel") {
    return (
      <section aria-label="Your listing" className="space-y-4">
        <h2 className="text-[19px] font-bold">Your listing · {percent}% ready</h2>
        <div className="space-y-4">{children}</div>
        {meter}
      </section>
    );
  }
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-panel">
      <PhotoChip photo={photo} onClick={onChip} />
      <section aria-label="Your listing" className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4">{children}</section>
      <div className="shrink-0 border-t px-4 pt-2 safe-bottom">{meter}</div>
    </div>
  );
}

/** The photo, small, with its live state; tapping it opens the editor. */
function PhotoChip({ photo, onClick }: { photo: StudioPhoto; onClick: () => void }) {
  const { retry } = usePhotos();
  const [now, setNow] = useState(Date.now());
  const [url, setUrl] = useState<string>();
  const ready = photo.status === "ready" && !!photo.cutoutRevision;
  const failed = photo.status === "failed";
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (ready && photo.imageId) return setUrl(photoUrl(photo.imageId, { revision: photo.cutoutRevision, preview: true }));
    if (!photo.file) return setUrl(photo.imageId ? photoUrl(photo.imageId, { preview: true }) : undefined);
    const next = URL.createObjectURL(photo.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [ready, photo.file, photo.imageId, photo.cutoutRevision]);
  const line = progressLine(photo, now);
  const text = ready ? "Ready · See it" : failed ? "Couldn't remove the background · Try again" : line?.text ?? "";
  return (
    <button type="button" onClick={() => (failed ? retry(photo.key) : onClick())}
      className="shrink-0 flex items-center gap-3 min-h-22 px-4 py-2 border-b text-left outline-none focus-visible:ring-2 ring-inset ring-accent">
      <span className={`shrink-0 size-18 rounded-control overflow-hidden ${ready ? "checkerboard " : ""}${ready ? "ring-2 ring-accent pulse-twice" : failed ? "ring-2 ring-warn" : ""}`}>
        {url && <img src={url} alt="" className={`size-full ${ready ? "object-contain" : "object-cover"} ${photo.status === "uploading" ? "opacity-50 grayscale" : ""}`} />}
      </span>
      <span className="flex-1 min-w-0 space-y-1.5">
        <span className={`block text-sm font-semibold tabular-nums ${failed ? "text-warn" : ""}`} aria-hidden={!ready && !failed}>{text}</span>
        {!ready && !failed && line && <ProgressBar bar={line.bar} />}
      </span>
    </button>
  );
}

function Question({ title, children, after }: { title: string; children: ReactNode; after?: ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="text-[22px] font-semibold leading-tight">{title}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
      {after}
    </fieldset>
  );
}

const Answer = ({ chosen, onClick, children, tag }: { chosen: boolean; onClick: () => void; children: ReactNode; tag?: string }) => (
  <Chip active={chosen} onClick={onClick} className="min-h-12! text-base! px-4!">
    {children}
    {tag && <span className="ml-2 text-xs font-semibold text-accent">{tag}</span>}
  </Chip>
);

function GuessCard({ category, onYes, onNo }: { category: Category; onYes: () => void; onNo: () => void }) {
  return (
    <Question title={`Is this a ${categoryName(category).toLowerCase()}?`}>
      <Answer chosen={false} onClick={onYes}>Yes</Answer>
      <Answer chosen={false} onClick={onNo}>No</Answer>
    </Question>
  );
}

/** A guess that arrives meanwhile only tags its chip; chips never move. */
function WhatCard({ photoKey, listing, guess, onPick }: { photoKey: string; listing: Listing; guess: Category | null; onPick: (c: Category, other?: string) => void }) {
  const [other, setOther, left] = useTyped(photoKey, "category_other", listing.category_other ?? "");
  const [more, setMore] = useState(left || MORE_CATEGORIES.includes(listing.category as Category) || listing.category === "other");
  const tag = (c: Category) => (c === guess ? "Looks like it" : undefined);
  return (
    <Question title="What are you selling?" after={more && (
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (other.trim()) onPick("other", other.trim()); }}>
        <input value={other} maxLength={40} onChange={(e) => setOther(e.target.value)} placeholder="Something else" aria-label="Something else, in your words"
          className={`flex-1 min-w-0 min-h-12 px-3 ${FIELD}`} />
        <Button type="submit" disabled={!other.trim()}>Use</Button>
      </form>
    )}>
      {MAIN_CATEGORIES.map((c) => <Answer key={c} chosen={listing.category === c} tag={tag(c)} onClick={() => onPick(c)}>{categoryName(c)}</Answer>)}
      {!more && <Answer chosen={false} onClick={() => setMore(true)}>Other…</Answer>}
      {more && MORE_CATEGORIES.map((c) => <Answer key={c} chosen={listing.category === c} tag={tag(c)} onClick={() => onPick(c)}>{categoryName(c)}</Answer>)}
    </Question>
  );
}

function BrandCard({ photoKey, listing, onBrand, onModel }: { photoKey: string; listing: Listing; onBrand: (b: string) => void; onModel: (m: string | null) => void }) {
  const brands = BRANDS[listing.category ?? "other"];
  const [own, setOwn, left] = useTyped(photoKey, "brand", listing.brand && !brands.includes(listing.brand) ? listing.brand : "");
  const [typing, setTyping] = useState(left || (!!listing.brand && !brands.includes(listing.brand)));
  const [model, setModel] = useTyped(photoKey, "model", listing.model ?? "");
  return (
    <Question title="What brand?" after={(
      <>
        {(typing || brands.length === 0) && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (own.trim()) onBrand(own.trim()); }}>
            <input value={own} maxLength={40} onChange={(e) => setOwn(e.target.value)} placeholder="Brand" aria-label="Brand, in your words"
              className={`flex-1 min-w-0 min-h-12 px-3 ${FIELD}`} />
            <Button type="submit" disabled={!own.trim()}>Use</Button>
          </form>
        )}
        {listing.brand && (
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onModel(model.trim() || null); }}>
            <label className="block text-sm font-semibold" htmlFor="listing-model">Model (if you know it)</label>
            <div className="flex gap-2">
              <input id="listing-model" value={model} maxLength={80} onChange={(e) => setModel(e.target.value)} placeholder="e.g. ThinkPad T480"
                className={`flex-1 min-w-0 min-h-12 px-3 ${FIELD}`} />
              <Button type="submit" kind={model.trim() ? "primary" : "plain"}>{model.trim() ? "Next" : "Add later"}</Button>
            </div>
          </form>
        )}
      </>
    )}>
      {brands.map((b) => <Answer key={b} chosen={listing.brand === b} onClick={() => { setTyping(false); onBrand(b); }}>{b}</Answer>)}
      {brands.length > 0 && <Answer chosen={typing} onClick={() => setTyping(true)}>Other…</Answer>}
    </Question>
  );
}

function TestedCard({ photoKey, listing, onAnswer }: { photoKey: string; listing: Listing; onAnswer: (c: ListingChanges, done: boolean) => void }) {
  const [issue, setIssue] = useTyped(photoKey, "issue_note", listing.issue_note ?? "");
  return (
    <Question title="Tested and working?" after={listing.tested === "issue" && (
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onAnswer({ issue_note: issue.trim() || null }, true); }}>
        <label className="block text-sm font-semibold" htmlFor="listing-issue">What's the issue? (one line)</label>
        <div className="flex gap-2">
          <input id="listing-issue" value={issue} maxLength={200} onChange={(e) => setIssue(e.target.value)} placeholder="e.g. battery lasts 1 hour"
            className={`flex-1 min-w-0 min-h-12 px-3 ${FIELD}`} />
          <Button type="submit">Next</Button>
        </div>
      </form>
    )}>
      {TESTED.map((t) => (
        <Answer key={t.value} chosen={listing.tested === t.value} onClick={() => {
          if (t.value === "issue") onAnswer({ tested: "issue" }, false);
          else if (t.value === "no") onAnswer({ tested: "no", issue_note: null, condition: "for_parts" }, true);
          else onAnswer({ tested: t.value, issue_note: null }, true);
        }}>{t.label}</Answer>
      ))}
    </Question>
  );
}

function IncludedCard({ listing, onChange, onDone }: { listing: Listing; onChange: (included: string[]) => void; onDone: () => void }) {
  const items = INCLUDED[listing.category ?? "other"];
  const toggle = (item: string) => {
    if (item === ONLY_ITEM) return onChange(listing.included.includes(ONLY_ITEM) ? [] : [ONLY_ITEM]);
    const rest = listing.included.filter((i) => i !== ONLY_ITEM);
    onChange(rest.includes(item) ? rest.filter((i) => i !== item) : [...rest, item]);
  };
  return (
    <Question title="What's included?" after={(
      <>
        <p className="text-sm text-muted">Buyers expect everything in your photos to be included.</p>
        <Button kind="primary" onClick={onDone}>Done</Button>
      </>
    )}>
      {items.map((i) => <Answer key={i} chosen={listing.included.includes(i)} onClick={() => toggle(i)}>{i}</Answer>)}
      <Answer chosen={listing.included.includes(ONLY_ITEM)} onClick={() => toggle(ONLY_ITEM)}>{ONLY_ITEM}</Answer>
    </Question>
  );
}
