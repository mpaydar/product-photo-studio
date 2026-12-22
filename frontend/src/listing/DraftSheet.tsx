import { useEffect, useState } from "react";
import type { StudioPhoto } from "../studio/photos";
import { Button, IconButton } from "../studio/ui";
import {
  buildDescription, buildTitle, categoryName, emptyListing, keptLines, marketCondition, MARKETS, needsReset, readiness, soldSearchUrl, TITLE_LIMIT, type Market,
} from "./listing";
import { keptInCollages } from "../collage/collages";
import { useListings } from "./listings";

const MARKET_NAMES: Record<Market, string> = { ebay: "eBay", facebook: "Facebook", poshmark: "Poshmark" };

/** The listing draft: copy each part into the marketplace. It never posts anything anywhere. */
export function DraftSheet({ photo, retentionHours, onClose, onDelete, onAsk }: {
  photo: StudioPhoto;
  /** The server's setting, when it says; never guessed. */
  retentionHours?: number;
  onClose: () => void;
  /** Deletes the photo and its draft now. */
  onDelete: () => void;
  /** Opens the quick questions. */
  onAsk: () => void;
}) {
  const listing = useListings((s) => s.entries[photo.key]?.listing) ?? emptyListing();
  const { answer, asking, setAsking } = useListings();
  const [deleting, setDeleting] = useState(false);
  const [market, setMarket] = useState<Market>("ebay");
  const [toast, setToast] = useState<string>();
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), 2000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const copy = (text: string, what: string) => {
    void navigator.clipboard?.writeText(text).then(() => setToast(`${what} copied`), () => setToast("Couldn't copy. Select the text and copy it."));
  };
  const edit = (field: "title" | "description", value: string | null) => answer(photo.key, photo.imageId, { [field]: { [market]: value } });

  const builtTitle = buildTitle(listing);
  const title = listing.title[market] ?? builtTitle;
  const builtDescription = buildDescription(listing);
  const description = listing.description[market] ?? builtDescription;
  const condition = marketCondition(market, listing.condition);
  const { kept, more } = keptLines(photo.expiresAt, retentionHours);
  const phone = window.matchMedia("(pointer: coarse)").matches;
  const specifics = market === "ebay" ? ([
    ["Brand", listing.brand],
    ["Model", listing.model],
    ["Type", listing.category === "other" ? listing.category_other : listing.category && categoryName(listing.category)],
    ["Condition", condition?.value],
    ["Condition note", condition?.note],
  ].filter(([, v]) => v) as [string, string][]) : [];

  return (
    <div role="dialog" aria-modal="true" aria-label="Listing draft" className="fixed inset-0 z-40 flex lg:justify-end bg-ink/30" onClick={onClose}>
      <div className="flex flex-col w-full lg:w-[26rem] h-full bg-panel lg:shadow-sheet safe-top safe-bottom" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 px-4 h-14 shrink-0 border-b">
          <h2 className="flex-1 text-[19px] font-bold">Listing draft</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-5">
          {/* About the whole draft, so above the marketplaces */}
          <div className="space-y-1 text-sm">
            {kept && <p>{kept}</p>}
            {deleting ? (
              <div role="alertdialog" aria-label="Delete now" className="rounded-control border border-warn p-3 space-y-3">
                <p className="text-base font-semibold">Delete this photo and its listing draft now? This can't be undone.{keptInCollages(photo.imageId)}</p>
                <div className="flex gap-2">
                  <Button className="text-warn! border-warn!" onClick={onDelete}>Delete</Button>
                  <Button autoFocus onClick={() => setDeleting(false)}>Keep</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                {more && <span className="text-muted">{more}</span>}
                <Button kind="quiet" className="text-sm! text-warn! -mx-4" onClick={() => setDeleting(true)}>Delete now</Button>
              </div>
            )}
          </div>

          <div role="tablist" aria-label="Marketplace" className="flex rounded-control border p-0.5">
            {MARKETS.map((m) => (
              <button key={m} type="button" role="tab" aria-selected={market === m} onClick={() => setMarket(m)}
                className={`flex-1 min-h-11 rounded-[calc(var(--radius-control)-2px)] font-semibold ${market === m ? "bg-accent text-accent-ink" : ""}`}>{MARKET_NAMES[m]}</button>
            ))}
          </div>

          {market === "poshmark" && listing.condition === "for_parts" && (
            <p className="text-sm text-warn">Poshmark has no 'for parts' condition. Check its electronics rules before listing a broken item there.</p>
          )}

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="draft-title" className="font-semibold">Title</label>
              <span className={`text-sm tabular-nums ${title.length > TITLE_LIMIT ? "text-warn" : "text-muted"}`}>{title.length} / {TITLE_LIMIT}</span>
            </div>
            <textarea id="draft-title" rows={2} value={title} maxLength={200} onChange={(e) => edit("title", e.target.value)}
              className="w-full rounded-control border px-3 py-2" />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => copy(title, "Title")}>Copy</Button>
              {listing.title[market] != null && listing.title[market] !== builtTitle && <Button kind="quiet" onClick={() => edit("title", null)}>Rebuild from answers</Button>}
            </div>
          </section>

          {readiness(listing, true) < 100 && (
            <Button kind="primary" className="w-full" onClick={onAsk}>{listing.cards_done.length > 0 ? "Answer the rest" : "Answer 5 quick questions"}</Button>
          )}
          {specifics.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Item specifics</h3>
                <Button kind="quiet" onClick={() => copy(specifics.map(([k, v]) => `${k}: ${v}`).join("\n"), "Item specifics")}>Copy all</Button>
              </div>
              <dl className="divide-y rounded-control border">
                {specifics.map(([k, v]) => (
                  <div key={k} className="flex items-center gap-2 pl-3 pr-1 min-h-12">
                    <dt className="w-32 shrink-0 text-sm text-muted">{k}</dt>
                    <dd className="flex-1 min-w-0 py-2 break-words">{v}</dd>
                    <Button kind="quiet" className="text-sm!" onClick={() => copy(v, k)}>Copy</Button>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {market !== "ebay" && condition && (
            <p><span className="text-muted">Condition: </span><span className="font-semibold">{condition.value}</span></p>
          )}

          <section className="space-y-2">
            <label htmlFor="draft-description" className="block font-semibold">Description</label>
            <textarea id="draft-description" rows={6} value={description} maxLength={4000} onChange={(e) => edit("description", e.target.value)}
              className="w-full rounded-control border px-3 py-2" />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => copy(description, "Description")}>Copy</Button>
              {listing.description[market] != null && listing.description[market] !== builtDescription && <Button kind="quiet" onClick={() => edit("description", null)}>Rebuild from answers</Button>}
            </div>
          </section>

          {needsReset(listing) && <p className="text-sm">Before shipping, reset it to factory settings and sign out of your accounts.</p>}

          <label className="flex items-center gap-3 min-h-11 text-sm">
            <input type="checkbox" className="size-5 accent-accent" checked={asking} onChange={(e) => setAsking(e.target.checked)} />
            Ask about the item while photos process
          </label>

          {/* A plain link: we show none of eBay's data. On a phone only once uploaded, as leaving may pause this page */}
          {(!phone || photo.imageId) && builtTitle && (
            <p className="text-sm">
              <a href={soldSearchUrl(listing, title)} target="_blank" rel="noopener noreferrer" className="inline-block py-3 underline underline-offset-4 font-semibold">See sold prices on eBay ↗</a>
              {phone && photo.status !== "ready" && <span className="block text-muted">Opens eBay. Your photo keeps processing here.</span>}
            </p>
          )}
        </div>
        {toast && <p role="status" className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-ink text-white text-sm px-4 py-2 shadow-float">{toast}</p>}
      </div>
    </div>
  );
}
