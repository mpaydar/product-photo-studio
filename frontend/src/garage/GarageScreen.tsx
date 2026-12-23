import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SERIAL_WARNING } from "../listing/listing";
import { useListings, useTextWarnings } from "../listing/listings";
import { usePhotos, type StudioPhoto } from "../studio/photos";
import { download, stillProcessing } from "../studio/saveAllRun";
import { photoUrl } from "../studio/server";
import { Button, Chip, Switch } from "../studio/ui";
import { embeddedPhoto } from "./embed";
import { draftDescription, draftTitle, garageCandidates, type GarageCandidate } from "./items";
import { buildGaragePage, findHandles, pageFileName, PAYMENTS, priceText, shownAddress, type GarageItem, type GarageSale } from "./page";
import { readSaved, writeSaved, type ItemChoice } from "./saved";

const FIELD = "block w-full min-h-11 rounded-control border border-control bg-panel px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-accent";

type Embed = { url: string; keptBackground: boolean } | "failed";
/** A new look, cutout or retake is a new picture. */
const embedKey = (p: StudioPhoto) => `${p.key}:${p.stamp ?? 0}:${p.cutoutRevision ?? 0}`;

export function GarageScreen() {
  const { photos } = usePhotos();
  const entries = useListings((s) => s.entries);
  const loadListing = useListings((s) => s.load);
  const [saved, setSaved] = useState(readSaved);
  const { sale } = saved;
  const [embeds, setEmbeds] = useState<Record<string, Embed>>({});
  const preview = useRef<HTMLElement>(null);

  useEffect(() => writeSaved(saved), [saved]);
  const setSale = (changes: Partial<GarageSale>) => setSaved((s) => ({ ...s, sale: { ...s.sale, ...changes } }));
  const setItem = (key: string, changes: Partial<ItemChoice>) =>
    setSaved((s) => ({ ...s, items: { ...s.items, [key]: { ...(s.items[key] ?? { picked: false, price: "" }), ...changes } } }));

  const ready = useMemo(() => photos.filter((p) => !stillProcessing(p) && p.status !== "failed"), [photos]);
  // Drafts made on another device come from the server
  useEffect(() => {
    for (const p of ready) if (p.imageId && !entries[p.key]) void loadListing(p.key, p.imageId);
    // Only when the photos change, not on every answer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, loadListing]);
  const candidates = useMemo(() => garageCandidates(ready, (p) => entries[p.key]?.listing), [ready, entries]);
  const picked = candidates.filter((c) => saved.items[c.key]?.picked);

  // Each picked item's main photo, made one at a time and kept while this screen is open
  const making = useRef(false);
  useEffect(() => {
    if (making.current) return;
    const next = picked.map((c) => c.photos[0]).find((p) => !embeds[embedKey(p)]);
    if (!next) return;
    making.current = true;
    void embeddedPhoto(next).then((made): Embed => made, (): Embed => "failed").then((made) => {
      making.current = false;
      setEmbeds((e) => ({ ...e, [embedKey(next)]: made }));
    });
  }, [picked, embeds]);

  const choiceOf = (c: GarageCandidate<StudioPhoto>): ItemChoice => saved.items[c.key] ?? { picked: false, price: "" };
  const titleOf = (c: GarageCandidate<StudioPhoto>) => choiceOf(c).title ?? draftTitle(c.listing);
  const descriptionOf = (c: GarageCandidate<StudioPhoto>) => choiceOf(c).description ?? draftDescription(c.listing);
  const embedOf = (c: GarageCandidate<StudioPhoto>) => embeds[embedKey(c.photos[0])];

  const pageItems: GarageItem[] = picked.map((c) => {
    const embed = embedOf(c);
    return { title: titleOf(c), description: descriptionOf(c), price: choiceOf(c).price, photo: embed && embed !== "failed" ? embed.url : undefined };
  });
  // Plain string work; React only touches the frame when the text changes
  const html = buildGaragePage(sale, pageItems);
  const waiting = picked.filter((c) => !embedOf(c)).length;
  const handles = [sale.title, sale.notes, sale.crossStreets, ...pageItems.flatMap((i) => [i.title, i.description])].flatMap(findHandles);
  const showing = shownAddress(sale) !== undefined;

  return (
    <div className="min-h-dvh bg-paper safe-top">
      <div className="flex items-center gap-2 p-2 lg:px-6 bg-panel border-b">
        <a href="#/" className="min-h-11 px-3 grid place-items-center rounded-control text-sm font-semibold">‹ Home</a>
        <h1 className="flex-1 truncate text-lg font-bold">Garage sale page</h1>
        <span className="rounded-full bg-accent-soft text-accent text-xs font-semibold px-2.5 py-1 mr-2">Preview</span>
      </div>

      <div className="max-w-6xl mx-auto p-3 pb-28 lg:p-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-6 lg:items-start">
        <div className="space-y-3 mb-3 lg:mb-0">
          {/* Safety first: the address choice and the photo check come before anything else (garage-sale research) */}
          <Section title="Before you share">
            <fieldset className="space-y-1">
              <legend className="sr-only">Address on the page</legend>
              <Radio name="address" checked={!sale.showExactAddress} onChange={() => setSale({ showExactAddress: false })}
                label="Hide exact address" hint="The page shows only the cross streets and ZIP." />
              <Radio name="address" checked={sale.showExactAddress} onChange={() => setSale({ showExactAddress: true })}
                label="Show exact address" hint="Anyone with the page can see it." />
            </fieldset>
            <p className="rounded-control bg-warn-soft text-warn text-sm px-3 py-2.5">
              Photos can show the inside of your home. Check each one for mail, family photos, house numbers, locks and windows before you share.
            </p>
            <p className="text-sm text-muted">Check your town's sign rules before you put up signs.</p>
          </Section>

          <Section title="Your sale">
            <Field label="Title">
              <input className={FIELD} value={sale.title} maxLength={80} onChange={(e) => setSale({ title: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="First day"><input type="date" className={FIELD} value={sale.startDate} onChange={(e) => setSale({ startDate: e.target.value })} /></Field>
              <Field label="Last day (optional)"><input type="date" className={FIELD} value={sale.endDate} min={sale.startDate || undefined} onChange={(e) => setSale({ endDate: e.target.value })} /></Field>
              <Field label="Starts at"><input type="time" className={FIELD} value={sale.startTime} onChange={(e) => setSale({ startTime: e.target.value })} /></Field>
              <Field label="Ends at"><input type="time" className={FIELD} value={sale.endTime} onChange={(e) => setSale({ endTime: e.target.value })} /></Field>
            </div>
          </Section>

          <Section title="Where">
            <Field label="Cross streets" hint="For example: Elm St & 3rd Ave">
              <input className={FIELD} value={sale.crossStreets} maxLength={100} onChange={(e) => setSale({ crossStreets: e.target.value })} />
            </Field>
            <Field label="ZIP">
              <input className={`${FIELD} max-w-40`} inputMode="numeric" autoComplete="off" value={sale.zip} maxLength={10} onChange={(e) => setSale({ zip: e.target.value })} />
            </Field>
            <Field label="Exact address (optional)" hint={sale.showExactAddress ? "Shown on the page." : "Not shown: you chose Hide exact address. Not saved on this device."}>
              <input className={FIELD} autoComplete="off" value={sale.exactAddress} maxLength={120} onChange={(e) => setSale({ exactAddress: e.target.value })} />
            </Field>
            {sale.showExactAddress && !showing && <p className="text-sm text-muted">Type the address to show it.</p>}
          </Section>

          <Section title="Details">
            <div>
              <p className="font-medium mb-2">Payment accepted</p>
              <div className="flex flex-wrap gap-2">
                {PAYMENTS.map((p) => (
                  <Chip key={p} active={sale.payments.includes(p)} onClick={() => setSale({ payments: sale.payments.includes(p) ? sale.payments.filter((x) => x !== p) : [...sale.payments, p] })}>{p}</Chip>
                ))}
              </div>
              <p className="mt-2 text-sm text-muted">Only the names go on the page, never your account or handle.</p>
            </div>
            <Switch label="Rain or shine" checked={sale.rainOrShine} onChange={(on) => setSale({ rainOrShine: on })} />
            <Switch label="No early birds" checked={sale.noEarlyBirds} onChange={(on) => setSale({ noEarlyBirds: on })} />
            <Field label="Notes (optional)">
              <textarea className={`${FIELD} min-h-24`} value={sale.notes} maxLength={600} onChange={(e) => setSale({ notes: e.target.value })} />
            </Field>
            {handles.length > 0 && (
              <p role="status" className="rounded-control bg-warn-soft text-warn text-sm px-3 py-2.5">
                Payment handles and links are left off the page ({handles.slice(0, 3).join(", ")}), so strangers can't send you fake payment requests.
              </p>
            )}
          </Section>

          <Section title={`Items${picked.length ? ` · ${picked.length} picked` : ""}`}>
            {candidates.length === 0 ? (
              <p className="text-muted">Add photos of your items first. Each listing draft becomes one item here.</p>
            ) : (
              <>
                <div className="flex gap-2">
                  <Button className="text-sm" onClick={() => setSaved((s) => ({ ...s, items: Object.fromEntries(candidates.map((c) => [c.key, { ...(s.items[c.key] ?? { price: "" }), picked: true }])) }))}>Pick all</Button>
                  {picked.length > 0 && <Button kind="quiet" className="text-sm" onClick={() => setSaved((s) => ({ ...s, items: Object.fromEntries(Object.entries(s.items).map(([k, v]) => [k, { ...v, picked: false }])) }))}>Clear</Button>}
                </div>
                <ul className="divide-y">
                  {candidates.map((c) => (
                    <ItemRow key={c.key} candidate={c} choice={choiceOf(c)} title={titleOf(c)} description={descriptionOf(c)} embed={embedOf(c)} onChange={(changes) => setItem(c.key, changes)} />
                  ))}
                </ul>
              </>
            )}
          </Section>
        </div>

        <section ref={preview} aria-label="Page preview" className="space-y-3 lg:sticky lg:top-6">
          <div className="rounded-sheet bg-panel border p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Preview</h2>
              {waiting > 0 && <p role="status" className="text-sm text-muted">Getting photos ready… {picked.length - waiting} of {picked.length}</p>}
            </div>
            {/* No scripts in the page, and none allowed in the frame */}
            <iframe title="Garage sale page preview" sandbox="" srcDoc={html} className="block w-full h-[70dvh] lg:h-[calc(100dvh-14rem)] rounded-control border bg-paper" />
            {/* Phones have it in the bar below */}
            <div className="hidden lg:block">
              <Button kind="primary" icon="download" className="w-full" disabled={waiting > 0} onClick={() => downloadPage(sale, html)}>
                Download page (.html)
              </Button>
            </div>
            <p className="text-sm text-muted">The page is made on this device and nothing is posted online. Share the file yourself, for example by text or in a group.</p>
          </div>
        </section>
      </div>

      {/* Phones: Download and the preview stay in reach */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 bg-panel border-t p-3 safe-bottom flex gap-2">
        <Button className="shrink-0" onClick={() => preview.current?.scrollIntoView({ behavior: "smooth" })}>Preview</Button>
        <Button kind="primary" icon="download" className="flex-1 whitespace-nowrap" disabled={waiting > 0} onClick={() => downloadPage(sale, html)}>
          {waiting > 0 ? "Getting photos ready…" : "Download page (.html)"}
        </Button>
      </div>
    </div>
  );
}

function downloadPage(sale: GarageSale, html: string) {
  download(new File([html], pageFileName(sale), { type: "text/html" }));
}

function ItemRow({ candidate, choice, title, description, embed, onChange }: {
  candidate: GarageCandidate<StudioPhoto>;
  choice: ItemChoice;
  title: string;
  description: string;
  embed?: Embed;
  onChange: (changes: Partial<ItemChoice>) => void;
}) {
  const photo = candidate.photos[0];
  const src = photo.thumb ?? (photo.imageId ? photoUrl(photo.imageId, { revision: photo.stopped ? undefined : photo.cutoutRevision, thumb: true }) : undefined);
  // Serials and IMEIs in what the page would say: warn, never block
  const serials = useTextWarnings(choice.picked ? photo.imageId : undefined, `${title}\n${description}`);
  const id = `garage-${candidate.key}`;
  return (
    <li className="py-3 space-y-2">
      <label htmlFor={id} className="flex items-center gap-3 min-h-14 cursor-pointer">
        <input id={id} type="checkbox" className="size-5 shrink-0 accent-accent" checked={choice.picked} onChange={(e) => onChange({ picked: e.target.checked })} />
        <span className="size-14 shrink-0 rounded-control overflow-hidden checkerboard">{src && <img src={src} alt="" className="size-full object-contain" />}</span>
        <span className="flex-1 min-w-0">
          <span className="block truncate font-medium">{title || "Untitled item"}</span>
          <span className="block truncate text-sm text-muted">
            {candidate.photos.length === 1 ? "1 photo" : `${candidate.photos.length} photos, the first one shown`}
            {choice.picked && priceText(choice.price) ? ` · ${priceText(choice.price)}` : ""}
          </span>
        </span>
      </label>
      {choice.picked && (
        <div className="space-y-2 pl-8">
          <Field label="Title on the page">
            <input className={FIELD} value={title} maxLength={80} placeholder="What is it?" onChange={(e) => onChange({ title: e.target.value })} />
          </Field>
          <Field label="Short description">
            <textarea className={`${FIELD} min-h-16`} value={description} maxLength={200} onChange={(e) => onChange({ description: e.target.value })} />
          </Field>
          <Field label="Your price (optional)" hint="Left blank, no price is shown.">
            <span className="relative block max-w-40">
              <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">$</span>
              <input className={`${FIELD} pl-7`} inputMode="decimal" autoComplete="off" value={choice.price} maxLength={10} onChange={(e) => onChange({ price: e.target.value.replace(/[^\d.,]/g, "") })} />
            </span>
          </Field>
          {serials.length > 0 && <p role="status" className="rounded-control bg-warn-soft text-warn text-sm px-3 py-2.5">{SERIAL_WARNING}</p>}
          {embed && embed !== "failed" && embed.keptBackground && (
            <p className="rounded-control bg-warn-soft text-warn text-sm px-3 py-2.5">This photo keeps its own background. Check that it shows nothing of your home.</p>
          )}
          {embed === "failed" && <p role="status" className="text-sm text-warn">This photo couldn't be added to the page. The item is shown without it.</p>}
        </div>
      )}
    </li>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-sheet bg-panel border p-4 space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-sm text-muted">{hint}</span>}
    </label>
  );
}

function Radio({ name, checked, onChange, label, hint }: { name: string; checked: boolean; onChange: () => void; label: string; hint: string }) {
  return (
    <label className={`flex items-start gap-3 min-h-11 rounded-control border px-3 py-2.5 cursor-pointer ${checked ? "border-accent bg-accent-soft" : "border-control"}`}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-1 size-5 shrink-0 accent-accent" />
      <span>
        <span className="block font-semibold">{label}</span>
        <span className="block text-sm text-muted">{hint}</span>
      </span>
    </label>
  );
}
