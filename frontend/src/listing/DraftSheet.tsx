import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, type KeyboardEvent as KeyPress } from "react";
import { copyHint, copyText } from "./copyText";
import { FIELD, RING } from "./field";
import { listingText, specificsOf } from "./listingText";
import type { StudioPhoto } from "../studio/photos";
import { Button, IconButton } from "../studio/ui";
import {
  buildDescription, buildTitle, cardsLeft, emptyListing, foundIn, keptLines, LIMITS, SERIAL_WARNING, marketCondition, marketsFor, needsReset, readiness, soldSearchUrl, type ListingWarning, type Market,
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
  const phone = window.matchMedia("(pointer: coarse)").matches;
  const inPanel = backTo !== undefined;
  // Focus lands on the heading, so a screen reader hears where it is; closing the sheet gives it back
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    heading.current?.focus();
    return () => {
      if (!inPanel) setTimeout(() => before?.isConnected && before.focus());
    };
  }, [inPanel]);
  const { answer, asking, setAsking } = useListings();
  const [chosen, setMarket] = useState<Market>("ebay");
  const [toast, setToast] = useState<{ text: string; stay?: boolean }>();
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), toast.stay ? 8000 : 2000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (!inPanel) return; // The sheet's dialog does it
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose, inPanel]);

  /** `box`: where the text stands, to select it when the browser can't copy. */
  const copy = async (text: string, what: string, box?: string) => {
    const field = box ? (document.getElementById(box) as HTMLTextAreaElement | null) : undefined;
    if (await copyText(text, field)) return setToast({ text: `${what} copied` });
    setToast({ text: field ? copyHint(phone, navigator.platform) : "This browser can't copy that here. Copy the title and description one by one.", stay: true });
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
  const { kept, more, short } = keptLines(photo.expiresAt, retentionHours);
  const specifics = specificsOf(listing, market);
  // ⇧⌘C or Ctrl+Shift+C: the whole listing, the same text as the .txt saved beside the photos
  const copyAll = useRef(() => {});
  /** Without a title the listing is hardly begun: a copy would only empty the clipboard of something better. */
  const nothing = !title.trim();
  copyAll.current = () => (nothing ? setToast({ text: "Nothing to copy yet. Add a title first." }) : void copy(listingText(listing, market), "Listing"));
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

  const missing = readiness(listing, true) < 100 || cardsLeft(listing) > 0;
  // Arrow keys move between the marketplaces, as in any row of tabs
  const onTabKey = (e: KeyPress<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const to = step ? markets[(markets.indexOf(market) + step + markets.length) % markets.length] : { Home: markets[0], End: markets.at(-1) }[e.key];
    if (!to) return;
    e.preventDefault();
    setMarket(to);
    document.getElementById(`draft-tab-${to}`)?.focus();
  };

  const body = (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto thin-scroll px-4 py-4 space-y-5">
        <div role="tablist" aria-label="Marketplace" className="flex rounded-control border p-0.5" onKeyDown={onTabKey}>
          {markets.map((m) => (
            <button key={m} id={`draft-tab-${m}`} type="button" role="tab" aria-selected={market === m} aria-controls="draft-market" tabIndex={market === m ? 0 : -1} onClick={() => setMarket(m)}
              className={`flex-1 min-h-11 rounded-[calc(var(--radius-control)-2px)] font-semibold ${RING} focus-visible:ring-offset-2 focus-visible:ring-offset-panel ${market === m ? "bg-accent text-accent-ink" : ""}`}>{MARKET_NAMES[m]}</button>
          ))}
        </div>

        <div role="tabpanel" id="draft-market" aria-labelledby={`draft-tab-${market}`} className="space-y-5">
          {market === "facebook" && <p className="text-sm text-muted">Facebook's text also works on OfferUp.</p>}
          {market === "swappa" && (
            <div className="space-y-1 text-sm">
              {listing.condition === "for_parts" && <p className="text-warn">Swappa takes only working devices with no cracked glass or water damage, so it has no condition for this one.</p>}
              <p>Swappa asks for the IMEI in its own private box. Don't put it in the description or photos.</p>
              <p className="text-muted">Swappa also needs a verification photo: write your listing code on paper, put it next to the item with the screen on, and take the photo after you create the listing.</p>
            </div>
          )}

          {/* Nothing to write from yet: the way to a title comes before the empty box */}
          {nothing && (
            <div className="space-y-2">
              <p className="text-sm">{listing.cards_done.length > 0 ? "Answer the rest" : "Answer 5 quick questions"} and we'll write the title and description for you.</p>
              <Button kind="primary" className="w-full" onClick={onAsk}>{listing.cards_done.length > 0 ? "Answer the rest" : "Answer 5 quick questions"}</Button>
            </div>
          )}

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="draft-title" className="font-semibold">Title</label>
              {limits.title && <span className={`text-sm tabular-nums ${title.length > limits.title ? "text-warn" : "text-muted"}`}>{title.length} / {limits.title}</span>}
            </div>
            <textarea id="draft-title" rows={2} value={title} maxLength={200} onChange={(e) => edit("title", e.target.value)} placeholder="e.g. Lenovo ThinkPad T480 Laptop"
              aria-describedby={titleWarnings.length ? "draft-title-serial" : undefined} className={`block w-full px-3 py-2 ${FIELD}`} />
            <SerialNote id="draft-title-serial" text={title} warnings={titleWarnings} />
            <div className="flex flex-wrap gap-2">
              <Button aria-label="Copy title" disabled={nothing} onClick={() => void copy(title, "Title", "draft-title")}>Copy</Button>
              {listing.title[market] != null && listing.title[market] !== builtTitle && <Button kind="quiet" onClick={() => edit("title", null)}>Rebuild from answers</Button>}
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="draft-description" className="font-semibold">Description</label>
              {limits.description && <span className={`text-sm tabular-nums ${description.length > limits.description ? "text-warn" : "text-muted"}`}>{description.length} / {limits.description}</span>}
            </div>
            <textarea id="draft-description" rows={nothing ? 3 : 6} value={description} maxLength={4000} onChange={(e) => edit("description", e.target.value)}
              aria-describedby={descriptionWarnings.length ? "draft-description-serial" : undefined} className={`block w-full px-3 py-2 ${FIELD}`} />
            <SerialNote id="draft-description-serial" text={description} warnings={descriptionWarnings} />
            <div className="flex flex-wrap gap-2">
              <Button aria-label="Copy description" disabled={!description.trim()} onClick={() => void copy(description, "Description", "draft-description")}>Copy</Button>
              <Button disabled={nothing} onClick={() => copyAll.current()}>Copy whole listing</Button>
              {listing.description[market] != null && listing.description[market] !== builtDescription && <Button kind="quiet" onClick={() => edit("description", null)}>Rebuild from answers</Button>}
            </div>
          </section>

          {missing && !nothing && <Button kind="primary" className="w-full" onClick={onAsk}>{listing.cards_done.length > 0 ? "Answer the rest" : "Answer 5 quick questions"}</Button>}

          {specifics.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">Item specifics</h3>
                <Button kind="quiet" className="-mr-4" onClick={() => void copy(specifics.map(([k, v]) => `${k}: ${v}`).join("\n"), "Item specifics")}>Copy specifics</Button>
              </div>
              <dl className="divide-y rounded-control border">
                {specifics.map(([k, v]) => (
                  <div key={k} className="flex items-center gap-2 pl-3 min-h-12">
                    <dt className="w-32 shrink-0 text-sm text-muted">{k}</dt>
                    <dd className="flex-1 min-w-0 py-2 break-words">{v}</dd>
                    <Button kind="quiet" className="text-sm!" aria-label={`Copy ${k.toLowerCase()}`} onClick={() => void copy(v, k)}>Copy</Button>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {market !== "ebay" && condition && (
            <p><span className="text-muted">Condition: </span><span className="font-semibold">{condition.value}</span></p>
          )}
        </div>

        {needsReset(listing) && <p className="text-sm">Before shipping, reset it to factory settings and sign out of your accounts.</p>}

        {/* A plain link: we show none of eBay's data. On a phone only once uploaded, as leaving may pause this page */}
        {(!phone || photo.imageId) && builtTitle && (
          <p className="text-sm">
            <a href={soldSearchUrl(listing, title)} target="_blank" rel="noopener noreferrer" className={`inline-block py-3 rounded-control underline underline-offset-4 font-semibold ${RING}`}>See sold prices on eBay ↗</a>
            {phone && photo.status !== "ready" && <span className="block text-muted">Opens eBay. Your photo keeps processing here.</span>}
          </p>
        )}

        <label className="flex items-center gap-3 min-h-11 text-sm">
          <input type="checkbox" className={`size-5 accent-accent rounded-sm ${RING} focus-visible:ring-offset-2 focus-visible:ring-offset-panel`} checked={asking} onChange={(e) => setAsking(e.target.checked)} />
          Ask about the item while photos process
        </label>

        <div className="space-y-1 text-sm border-t pt-4">
          {kept && <p>{kept}</p>}
          {more && <p className="text-muted">{more}</p>}
          <Button kind="quiet" className="text-sm! text-warn! -ml-4" onClick={onDelete}>Delete now</Button>
        </div>
      </div>
      {toast && <p role="status" className="absolute bottom-6 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-2rem)] text-center rounded-3xl bg-toast text-ink text-sm px-4 py-2 border shadow-float">{toast.text}</p>}
    </>
  );
  const under = short && <p className="text-[13px] text-muted">{short}</p>;

  if (inPanel) {
    return (
      <div className="relative flex flex-col h-full min-h-0">
        <header className="shrink-0 px-4 pt-2 pb-2 border-b">
          <Button kind="quiet" className="text-sm! -ml-4" onClick={onClose}>‹ Back to {backTo}</Button>
          <h2 ref={heading} tabIndex={-1} className="text-[21px] font-bold outline-none">Listing draft</h2>
          {under}
        </header>
        {body}
      </div>
    );
  }
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => { e.preventDefault(); heading.current?.focus(); }}
          className="fixed z-40 inset-y-0 right-0 flex flex-col w-full lg:w-[26rem] bg-panel lg:shadow-sheet safe-top safe-bottom outline-none">
          <header className="flex items-center gap-2 px-4 h-14 shrink-0 border-b">
            <div className="flex-1 min-w-0 leading-tight">
              <Dialog.Title ref={heading} tabIndex={-1} className="text-[19px] font-bold outline-none">Listing draft</Dialog.Title>
              {under}
            </div>
            <IconButton icon="close" label="Close" onClick={onClose} />
          </header>
          {body}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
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
