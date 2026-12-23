import { useEffect, useRef, useState } from "react";
import { listingText, specificsOf } from "./listingText";
import type { StudioPhoto } from "../studio/photos";
import { Button, IconButton } from "../studio/ui";
import {
  buildDescription, buildTitle, emptyListing, foundIn, keptLines, LIMITS, SERIAL_WARNING, marketCondition, marketsFor, needsReset, readiness, soldSearchUrl, type ListingWarning, type Market,
} from "./listing";
import { useListings, useTextWarnings } from "./listings";

const MARKET_NAMES: Record<Market, string> = { ebay: "eBay", facebook: "Facebook", mercari: "Mercari", swappa: "Swappa" };

/** The listing draft: copy each part into the marketplace. It never posts anything anywhere. */
export function DraftSheet({ photo, retentionHours, onClose, onDelete, onAsk, backTo }: {
  photo: StudioPhoto;
  /**
   * On a computer the draft is a state of the right panel, not a modal (Spotlight §5.4): "‹ Back to Looks" names
   * the tool it returns to. Without it, the sheet over the editor, as on phones.
   */
  backTo?: string;
  /** The server's setting, when it says; never guessed. */
  retentionHours?: number;
  onClose: () => void;
  /** Deletes the photo and its draft now. */
  onDelete: () => void;
  /** Opens the quick questions. */
  onAsk: () => void;
}) {
  const listing = useListings((s) => s.entries[photo.key]?.listing) ?? emptyListing();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { answer, asking, setAsking } = useListings();
  const [chosen, setMarket] = useState<Market>("ebay");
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
  // Swappa goes when the item isn't one it takes: back to eBay rather than an empty tab
  const markets = marketsFor(listing);
  const market = markets.includes(chosen) ? chosen : "ebay";
  const limits = LIMITS[market];
  const edit = (field: "title" | "description", value: string | null) => answer(photo.key, photo.imageId, { [field]: { [market]: value } });

  const builtTitle = buildTitle(listing, market);
  const title = listing.title[market] ?? builtTitle;
  const builtDescription = buildDescription(listing);
  const description = listing.description[market] ?? builtDescription;
  // Serials and IMEIs in what the seller will copy (Backend §7.2): warn only, the text stays theirs
  const titleWarnings = useTextWarnings(photo.imageId, title);
  const descriptionWarnings = useTextWarnings(photo.imageId, description);
  const condition = marketCondition(market, listing.condition);
  const { kept, more } = keptLines(photo.expiresAt, retentionHours);
  const phone = window.matchMedia("(pointer: coarse)").matches;
  const specifics = specificsOf(listing, market);
  // ⇧⌘C or Ctrl+Shift+C: the whole listing, the same text as the .txt saved beside the photos
  const copyAll = useRef(() => {});
  copyAll.current = () => copy(listingText(listing, market), "Listing");
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.key.toLowerCase() !== "c") return;
      if ((e.target as Element | null)?.closest?.("input, textarea") && window.getSelection()?.toString()) return;
      e.preventDefault();
      copyAll.current();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  const inPanel = backTo !== undefined;
  const frame = inPanel
    ? { className: "relative flex flex-col h-full" }
    : { role: "dialog", "aria-modal": true, "aria-label": "Listing draft", className: "fixed inset-0 z-40 flex lg:justify-end bg-black/50", onClick: onClose };
  return (
    <div {...frame}>
      <div className={inPanel ? "relative flex flex-col h-full min-h-0" : "flex flex-col w-full lg:w-[26rem] h-full bg-panel lg:shadow-sheet safe-top safe-bottom"} onClick={(e) => e.stopPropagation()}>
        {inPanel ? (
          <header className="shrink-0 px-4 pt-2 pb-1 border-b">
            <Button kind="quiet" className="text-sm! -ml-4" onClick={onClose}>‹ Back to {backTo}</Button>
            {/* Focus lands here on open, so a screen reader hears where it is */}
            <h2 ref={heading} tabIndex={-1} className="text-[21px] font-bold pb-2 outline-none">Listing draft</h2>
          </header>
        ) : (
          <header className="flex items-center gap-2 px-4 h-14 shrink-0 border-b">
            <h2 className="flex-1 text-[19px] font-bold">Listing draft</h2>
            <IconButton icon="close" label="Close" onClick={onClose} />
          </header>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll px-4 py-4 space-y-5">
          {/* About the whole draft, so above the marketplaces */}
          <div className="space-y-1 text-sm">
            {kept && <p>{kept}</p>}
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              {more && <span className="text-muted">{more}</span>}
              <Button kind="quiet" className="text-sm! text-warn! -mx-4" onClick={onDelete}>Delete now</Button>
            </div>
          </div>

          <div role="tablist" aria-label="Marketplace" className="flex rounded-control border p-0.5">
            {markets.map((m) => (
              <button key={m} type="button" role="tab" aria-selected={market === m} onClick={() => setMarket(m)}
                className={`flex-1 min-h-11 rounded-[calc(var(--radius-control)-2px)] font-semibold ${market === m ? "bg-accent text-accent-ink" : ""}`}>{MARKET_NAMES[m]}</button>
            ))}
          </div>

          {market === "facebook" && <p className="text-sm text-muted">Facebook's text also works on OfferUp.</p>}
          {market === "swappa" && (
            <div className="space-y-1 text-sm">
              {listing.condition === "for_parts" && <p className="text-warn">Swappa takes only working devices with no cracked glass or water damage, so it has no condition for this one.</p>}
              <p>Swappa asks for the IMEI in its own private box. Don't put it in the description or photos.</p>
              <p className="text-muted">Swappa also needs a verification photo: write your listing code on paper, put it next to the item with the screen on, and take the photo after you create the listing.</p>
            </div>
          )}

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="draft-title" className="font-semibold">Title</label>
              {limits.title && <span className={`text-sm tabular-nums ${title.length > limits.title ? "text-warn" : "text-muted"}`}>{title.length} / {limits.title}</span>}
            </div>
            <textarea id="draft-title" rows={2} value={title} maxLength={200} onChange={(e) => edit("title", e.target.value)}
              aria-describedby={titleWarnings.length ? "draft-title-serial" : undefined} className="w-full rounded-control border px-3 py-2" />
            <SerialNote id="draft-title-serial" text={title} warnings={titleWarnings} />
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
            <div className="flex items-center justify-between">
              <label htmlFor="draft-description" className="font-semibold">Description</label>
              {limits.description && <span className={`text-sm tabular-nums ${description.length > limits.description ? "text-warn" : "text-muted"}`}>{description.length} / {limits.description}</span>}
            </div>
            <textarea id="draft-description" rows={6} value={description} maxLength={4000} onChange={(e) => edit("description", e.target.value)}
              aria-describedby={descriptionWarnings.length ? "draft-description-serial" : undefined} className="w-full rounded-control border px-3 py-2" />
            <SerialNote id="draft-description-serial" text={description} warnings={descriptionWarnings} />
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
        {toast && <p role="status" className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-toast text-ink text-sm px-4 py-2 shadow-float">{toast}</p>}
      </div>
    </div>
  );
}

/** Under a field: what looks like a serial or IMEI, quoted so the seller can find it. Never blocks a copy. */
function SerialNote({ id, text, warnings }: { id: string; text: string; warnings: ListingWarning[] }) {
  if (warnings.length === 0) return null;
  const found = foundIn(text, warnings);
  return (
    <p id={id} role="status" className="text-sm text-warn">
      {found.length > 0 && <span className="font-semibold">{found.map((f) => `“${f}”`).join(", ")}: </span>}
      {SERIAL_WARNING}
    </p>
  );
}
