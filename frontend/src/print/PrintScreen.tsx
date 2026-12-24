import { useEffect, useMemo, useRef, useState } from "react";
import "./print.css";
import { buildDescription, categoryName, type Listing } from "../listing/listing";
import { useListings } from "../listing/listings";
import { itemStem } from "../studio/saveAll";
import { bothWhy, upToThree } from "../studio/saveAll";
import { finishedPhoto, NotDrawn, stillProcessing } from "../studio/saveAllRun";
import { usePhotos, type StudioPhoto } from "../studio/photos";
import { Button, Chip } from "../studio/ui";
import {
  catalogPageCount, categoriesLine, dateText, hasDraft, hoursText, itemTitle, pageLabel, PAYMENTS, paginate, pickFeatured, priceText, shorten, whereLines, zipLooksOff,
  type CatalogItem, type SaleDetails,
} from "./plan";
import { admit, useSetup, type PrintSetup } from "./store";

interface Entry extends CatalogItem {
  /** The item's first photo. */
  photo: StudioPhoto;
}

/** The seller's photos as items: photos of one draft are one item, led by the first. In the seller's order. */
function itemsOf(photos: StudioPhoto[], setup: PrintSetup, drafts: Record<string, { listing: Listing }>): Entry[] {
  const seen = new Map<string, Entry>();
  for (const photo of photos) {
    if (stillProcessing(photo) || photo.status !== "ready") continue;
    const listing = drafts[photo.key]?.listing;
    const stem = hasDraft(listing) ? itemStem(listing) : "";
    const id = stem ? `item:${stem}` : photo.key;
    if (seen.has(id)) continue;
    const draft = hasDraft(listing) ? listing : undefined;
    seen.set(id, {
      key: photo.key,
      photo,
      title: itemTitle(draft, photo.name),
      description: draft ? shorten(draft.description.facebook ?? draft.description.ebay ?? buildDescription(draft)) : "",
      price: setup.prices[photo.key] ?? "",
      category: draft?.category ? (draft.category === "other" ? draft.category_other?.trim() || undefined : categoryName(draft.category)) : undefined,
    });
  }
  const all = [...seen.values()];
  const rank = new Map(setup.order.map((k, i) => [k, i]));
  // Items the seller placed come first in their order; new ones follow as the photos are ordered
  return all.map((e, i) => ({ e, i })).sort((a, b) => (rank.get(a.e.key) ?? 1e6 + a.i) - (rank.get(b.e.key) ?? 1e6 + b.i)).map((x) => x.e);
}

type Why = "edits" | "server" | "both" | "retaken" | "picture";
/** Under the page's buttons, one line per reason: "Not printed: Front, Back. We can't reach the server." */
export function missingLine(titles: string[], why: Why): string {
  const its = titles.length === 1 ? "its" : "their";
  return `Not printed: ${upToThree(titles)}. ${why === "server" ? "We can't reach the server." : why === "both" ? bothWhy(titles.length)
    : why === "retaken" ? `${titles.length === 1 ? "This photo was" : "These photos were"} retaken on another device. Open ${titles.length === 1 ? "it" : "them"} to check.`
    : why === "edits" ? `We couldn't load ${its} edits.` : `We couldn't load ${its} ${titles.length === 1 ? "picture" : "pictures"}.`}`;
}

/** Finished pictures, made one at a time in this browser and kept for the page's life. */
function usePictures(entries: Entry[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const made = useRef(new Map<string, string>());
  const [round, setRound] = useState(0);
  const why = useRef(new Map<string, Why>());
  const wanted = entries.map((e) => `${e.key}:${e.photo.stamp ?? 0}`).join("|");
  useEffect(() => {
    let live = true;
    void (async () => {
      for (const e of entries) {
        const id = `${e.key}:${e.photo.stamp ?? 0}`;
        if (made.current.has(id)) continue;
        try {
          const url = URL.createObjectURL(await finishedPhoto(e.photo));
          made.current.set(id, url);
        } catch (err) {
          why.current.set(id, err instanceof NotDrawn ? err.why : "picture");
          made.current.set(id, "");
        }
        if (!live) return;
        setUrls(Object.fromEntries(made.current));
      }
      if (live) setUrls(Object.fromEntries(made.current));
    })();
    return () => { live = false; };
    // eslint-disable-next-line
  }, [wanted, round]);
  useEffect(() => () => { for (const url of made.current.values()) if (url) URL.revokeObjectURL(url); }, []);
  const ids = (e: Entry) => `${e.key}:${e.photo.stamp ?? 0}`;
  const waiting = entries.filter((e) => urls[ids(e)] === undefined).length;
  // Not made, for example because its edits couldn't be read: named on the page, never a silent gap
  const missing = (["server", "edits", "both", "retaken", "picture"] as const)
    .map((reason) => ({ reason, titles: entries.filter((e) => urls[ids(e)] === "" && why.current.get(ids(e)) === reason).map((e) => e.title) }))
    .filter((m) => m.titles.length > 0);
  const again = () => {
    for (const [id, url] of made.current) if (!url) made.current.delete(id);
    setUrls(Object.fromEntries(made.current));
    setRound((n) => n + 1);
  };
  return { urlOf: (e: Entry) => urls[ids(e)] || undefined, waiting, missing, again };
}

const field = "w-full min-h-11 rounded-control border border-control bg-panel px-3 text-base outline-none focus-visible:ring-2 ring-accent";
const label = "block text-sm font-semibold mb-1";
/** Every control here is at least 44 x 44 px to tap. */
export const TAP = "min-h-11 min-w-11";

export function PrintScreen() {
  const { photos, loaded } = usePhotos();
  const drafts = useListings((s) => s.entries);
  const [setup, change] = useSetup();
  const [mode, setMode] = useState<"catalog" | "flyer">("catalog");
  const all = useMemo(() => itemsOf(photos, setup, drafts), [photos, setup, drafts]);
  // Drafts kept on the server (made on another device, or before this browser's storage was cleared) are
  // read once per photo, the way the editor reads them
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const p of photos) {
      if (stillProcessing(p) || p.status !== "ready" || !p.imageId || asked.current.has(p.key)) continue;
      asked.current.add(p.key);
      void useListings.getState().load(p.key, p.imageId);
    }
  }, [photos]);
  // Photos that finish while this screen is open join the list
  const keys = all.map((e) => e.key).join("|");
  useEffect(() => {
    change((s) => admit(s, keys ? keys.split("|") : []));
    // eslint-disable-next-line
  }, [keys]);
  const items = all.filter((e) => !setup.off.includes(e.key));
  const featured = pickFeatured(items, setup.featured);
  const { urlOf, waiting, missing, again } = usePictures(mode === "catalog" ? items : featured);
  const d = setup.details;
  const setDetails = (patch: Partial<SaleDetails>) => change((s) => ({ ...s, details: { ...s.details, ...patch } }));
  const toggle = (list: "off" | "featured", key: string) =>
    change((s) => ({ ...s, edited: s.edited || list === "off", [list]: s[list].includes(key) ? s[list].filter((k) => k !== key) : [...s[list], key] }));
  const move = (key: string, by: -1 | 1) => change((s) => {
    const keys = all.map((e) => e.key);
    const i = keys.indexOf(key);
    const j = i + by;
    if (j < 0 || j >= keys.length) return s;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    return { ...s, order: keys, edited: true };
  });

  const pages = paginate(items, setup.perPage);
  const cats = categoriesLine(items.map((e) => e.category));
  const hours = hoursText(d);
  const where = whereLines(d);
  const saleTitle = d.title.trim() || "Sale";

  return (
    <div className="print-root min-h-dvh safe-top safe-bottom bg-paper">
      <div className="no-print bg-panel border-b">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 py-4 flex flex-wrap items-center gap-3">
          <a href="#/" className={`${TAP} inline-flex items-center font-semibold underline underline-offset-4`}>‹ Back</a>
          <h1 className="font-bold text-lg flex-1">Print catalog</h1>
          <Button kind="primary" className={`${TAP} min-h-14 px-8 text-lg font-bold`} disabled={items.length === 0 || waiting > 0} onClick={() => window.print()}>
            {waiting > 0 ? `Getting photos… ${waiting} left` : mode === "catalog" ? "Print catalog" : "Print flyer"}
          </Button>
        </div>
        {missing.length > 0 && (
          <div role="alert" className="max-w-5xl mx-auto px-4 sm:px-8 pb-2 flex flex-wrap items-center gap-x-3 text-sm text-warn">
            <span>{missing.map((m) => <span key={m.reason} className="block">{missingLine(m.titles, m.reason)}</span>)}</span>
            <button type="button" className="min-h-11 min-w-11 underline underline-offset-2 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={again}>Try again</button>
          </div>
        )}
        <p className="max-w-5xl mx-auto px-4 sm:px-8 pb-3 text-sm text-muted">
          In the print window, choose Save as PDF to keep a file. Letter paper, any printer.
        </p>
      </div>

      <div className="no-print max-w-5xl mx-auto px-4 sm:px-8 py-6 grid gap-8 lg:grid-cols-[22rem_1fr] lg:items-start">
        <div className="space-y-6">
          <div role="group" aria-label="What to print" className="flex gap-2">
            <Chip className={TAP} active={mode === "catalog"} onClick={() => setMode("catalog")}>Catalog</Chip>
            <Chip className={TAP} active={mode === "flyer"} onClick={() => setMode("flyer")}>Flyer</Chip>
          </div>

          <section className="space-y-3" aria-label="Sale details">
            <h2 className="font-bold">Sale details</h2>
            <label className="block"><span className={label}>Sale title</span><input className={field} value={d.title} placeholder="Big Garage Sale" onChange={(e) => setDetails({ title: e.target.value })} /></label>
            <label className="block"><span className={label}>Date</span><input type="date" className={field} value={d.date} onChange={(e) => setDetails({ date: e.target.value })} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className={label}>Starts</span><input type="time" className={field} value={d.start} onChange={(e) => setDetails({ start: e.target.value })} /></label>
              <label className="block"><span className={label}>Ends</span><input type="time" className={field} value={d.end} onChange={(e) => setDetails({ end: e.target.value })} /></label>
            </div>
            <label className="block"><span className={label}>Area</span><input className={field} value={d.area} placeholder="Neighborhood or town" onChange={(e) => setDetails({ area: e.target.value })} /></label>
            <label className="block"><span className={label}>Cross streets</span><input className={field} value={d.crossStreets} placeholder="Elm St & 4th Ave" onChange={(e) => setDetails({ crossStreets: e.target.value })} /></label>
            <label className="block">
              <span className={label}>ZIP</span>
              <input className={field} inputMode="numeric" autoComplete="postal-code" value={d.zip} onChange={(e) => setDetails({ zip: e.target.value })} />
              {zipLooksOff(d.zip) && <span role="status" className="block mt-1 text-sm text-warn">A ZIP is usually 5 digits. It prints as you typed it.</span>}
            </label>
            <label className="block">
              <span className={label}>Street address (optional)</span>
              <input className={field} autoComplete="off" value={d.address} onChange={(e) => setDetails({ address: e.target.value })} />
              <span className="block mt-1 text-sm text-muted">Left empty, the flyer shows only cross streets and ZIP.</span>
            </label>
            <fieldset>
              <legend className={label}>Payments accepted</legend>
              <div className="flex flex-wrap gap-2">
                {PAYMENTS.map((p) => (
                  <Chip key={p} className={TAP} active={d.payments.includes(p)} onClick={() => setDetails({ payments: d.payments.includes(p) ? d.payments.filter((x) => x !== p) : [...d.payments, p] })}>{p}</Chip>
                ))}
              </div>
            </fieldset>
            <label className="block"><span className={label}>Short web address for the QR spot</span><input className={field} inputMode="url" autoCapitalize="none" value={d.shortUrl} placeholder="example.com/mysale" onChange={(e) => setDetails({ shortUrl: e.target.value })} /></label>
          </section>

          {mode === "catalog" && (
            <div>
              <span className={label}>Items on a page</span>
              <div role="group" aria-label="Items on a page" className="flex gap-2">
                {[2, 3, 4].map((n) => <Chip key={n} className={TAP} active={setup.perPage === n} onClick={() => change((s) => ({ ...s, perPage: n }))}>{n}</Chip>)}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-6 min-w-0">
          <section aria-label="Items">
            <h2 className="font-bold mb-1">Items</h2>
            <p className="text-sm text-muted mb-3">
              Type a price only if you want one printed. {mode === "flyer" ? "Star 3 to 6 items for the flyer." : "Items without a price get a line to write on."}
            </p>
            {loaded && all.length === 0 && <p className="text-muted">No finished photos yet. Add photos on the start screen first.</p>}
            <ul className="space-y-2">
              {all.map((e, i) => {
                const on = !setup.off.includes(e.key);
                return (
                  <li key={e.key} className="flex flex-wrap items-center gap-2 rounded-control border bg-panel p-2">
                    <label className={`${TAP} flex items-center gap-2 flex-1 min-w-40`}>
                      <input type="checkbox" className="size-5 accent-accent" checked={on} onChange={() => toggle("off", e.key)} />
                      <span className={`truncate font-semibold ${on ? "" : "text-muted line-through"}`}>{e.title}</span>
                    </label>
                    <label className="flex items-center gap-1">
                      <span className="sr-only">Price for {e.title}</span>
                      <span aria-hidden className="text-muted">$</span>
                      <input className={`${field} w-24`} inputMode="decimal" placeholder="Price" value={setup.prices[e.key] ?? ""}
                        onChange={(ev) => change((s) => ({ ...s, prices: { ...s.prices, [e.key]: ev.target.value } }))} />
                    </label>
                    <Chip className={TAP} active={setup.featured.includes(e.key)} aria-label={`Feature ${e.title} on the flyer`} onClick={() => toggle("featured", e.key)}>★</Chip>
                    <button type="button" className={`${TAP} size-11 rounded-control border border-control disabled:opacity-30`} aria-label={`Move ${e.title} up`} disabled={i === 0} onClick={() => move(e.key, -1)}>↑</button>
                    <button type="button" className={`${TAP} size-11 rounded-control border border-control disabled:opacity-30`} aria-label={`Move ${e.title} down`} disabled={i === all.length - 1} onClick={() => move(e.key, 1)}>↓</button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>

      <main className="print-root max-w-5xl mx-auto px-4 sm:px-8 pb-12 space-y-6" aria-label="Preview">
        <h2 className="no-print font-bold">Preview</h2>
        {mode === "catalog" ? (
          <>
            <section className="sheet cover" aria-label={`Cover page, page 1 of ${catalogPageCount(pages.length)}`}>
              <h1>{saleTitle}</h1>
              {(dateText(d.date) || hours) && <p className="when">{[dateText(d.date), hours].filter(Boolean).join(" · ")}</p>}
              {d.area.trim() && <p className="where">{d.area.trim()}</p>}
              <p className="count">{items.length} {items.length === 1 ? "item" : "items"}</p>
            </section>
            {pages.map((page, p) => (
              <section key={p} className="sheet" aria-label={pageLabel(p, pages.length)}>
                <div className={`items cols-${setup.perPage}`} style={{ gridTemplateRows: `repeat(${setup.perPage}, 1fr)` }}>
                  {page.map((e) => <ItemRow key={e.key} item={e} src={urlOf(e)} />)}
                </div>
                <p className="pageno">{saleTitle} · {pageLabel(p, pages.length)}</p>
              </section>
            ))}
          </>
        ) : (
          <section className="sheet flyer" aria-label="Flyer">
            {cats && <p className="cats">{cats}</p>}
            <h1>{saleTitle}</h1>
            <div className="facts">
              {dateText(d.date) && <p className="big">{dateText(d.date)}</p>}
              {hours && <p className="big">{hours}</p>}
              {where.map((l) => <p key={l} className="mid">{l}</p>)}
            </div>
            <div className="rules"><span>Rain or shine</span><span>No early birds</span></div>
            {d.payments.length > 0 && <p className="cats">We accept: {d.payments.join(", ")}</p>}
            <div className={`feat n-${featured.length}`}>
              {featured.map((e) => {
                const price = priceText(e.price);
                const src = urlOf(e);
                return (
                  <figure key={e.key}>
                    {src ? <img src={src} alt={e.title} /> : <span className="empty">{e.title}</span>}
                    <figcaption>{price}</figcaption>
                  </figure>
                );
              })}
            </div>
            <div className="foot">
              <div className="qr" role="img" aria-label="Space for a QR code">QR code goes here</div>
              <p className="url"><small>More photos and details</small>{d.shortUrl.trim() || "your short web address"}</p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function ItemRow({ item, src }: { item: Entry; src?: string }) {
  const price = priceText(item.price);
  return (
    <article className="item">
      {src ? <img className="pic" src={src} alt="" /> : <span className="pic empty">{item.title}</span>}
      <div>
        <h2>{item.title}</h2>
        {item.description && <p>{item.description}</p>}
        {price ? <p className="price">{price}</p> : <p className="price blank" aria-label="Price: ____">$</p>}
      </div>
    </article>
  );
}
