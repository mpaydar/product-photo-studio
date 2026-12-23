/**
 * The printable catalog and flyer, as plain data: which items go where. No prices are made here: the only
 * price that can appear is one the seller typed.
 */
import { buildTitle, type Listing } from "../listing/listing";

export const PER_PAGE_MIN = 2;
export const PER_PAGE_MAX = 4;
export const FEATURED_MIN = 3;
export const FEATURED_MAX = 6;

/** One item as the catalog shows it. */
export interface CatalogItem {
  key: string;
  title: string;
  description: string;
  /** Exactly what the seller typed for the price, or empty. */
  price: string;
  category?: string;
}

export const clampPerPage = (n: number) => Math.min(PER_PAGE_MAX, Math.max(PER_PAGE_MIN, Math.round(n) || PER_PAGE_MIN));

/**
 * Splits items over as few pages as fit `perPage` (2 to 4), then evens them out so a last page never holds
 * one lonely item when more than one page is needed: 4 items at 3 a page are 2 + 2, not 3 + 1.
 */
export function paginate<T>(items: T[], perPage: number): T[][] {
  const per = clampPerPage(perPage);
  if (items.length === 0) return [];
  const pages = Math.ceil(items.length / per);
  const base = Math.floor(items.length / pages);
  const extra = items.length % pages;
  const out: T[][] = [];
  let at = 0;
  for (let i = 0; i < pages; i++) {
    const n = base + (i < extra ? 1 : 0);
    out.push(items.slice(at, at + n));
    at += n;
  }
  return out;
}

/**
 * The flyer's 3 to 6 featured items. The seller's marks win, in the seller's order of the catalog. Over 6
 * marked, the first 6 stay; under 3 (or none), the next items in the seller's order fill up to 3, or up to 6
 * when nothing was marked. Fewer than 3 items in all gives all of them.
 */
export function pickFeatured<T extends { key: string }>(items: T[], marked: string[]): T[] {
  const mark = new Set(marked);
  let chosen = items.filter((i) => mark.has(i.key)).slice(0, FEATURED_MAX);
  const want = mark.size === 0 ? FEATURED_MAX : FEATURED_MIN;
  if (chosen.length < want) {
    const have = new Set(chosen.map((i) => i.key));
    const fill = items.filter((i) => !have.has(i.key)).slice(0, want - chosen.length);
    const add = new Set([...have, ...fill.map((i) => i.key)]);
    chosen = items.filter((i) => add.has(i.key));
  }
  return chosen;
}

/**
 * The seller's price as it prints: what they typed, with a "$" in front when it is only a number. Nothing
 * typed (or only spaces) gives "", and the page then shows a blank line to write on.
 */
export function priceText(typed: string | undefined): string {
  const t = (typed ?? "").trim();
  if (!t) return "";
  return /^\d[\d,]*(\.\d{1,2})?$/.test(t) ? `$${t}` : t;
}

/** The text kept short at a word, with "…" when cut. */
export function shorten(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

export const PAYMENTS = ["Cash", "Venmo", "Zelle", "Cash App", "Card"] as const;

/** The sale's details, as the seller typed them. */
export interface SaleDetails {
  title: string;
  /** "2026-12-27" from a date field. */
  date: string;
  /** "08:00" from a time field. */
  start: string;
  end: string;
  area: string;
  crossStreets: string;
  zip: string;
  /** Only when the seller types one. */
  address: string;
  /** Yard signs print the address only when this is ticked. Off by default. */
  showAddress: boolean;
  payments: string[];
  /** Printed beside the QR spot. */
  shortUrl: string;
}

export const emptyDetails = (): SaleDetails => ({
  title: "", date: "", start: "", end: "", area: "", crossStreets: "", zip: "", address: "", showAddress: false, payments: ["Cash"], shortUrl: "",
});

/** "2026-12-27" as "Sunday, December 27" (no time zone shifts it). */
export function dateText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
}

/** "13:05" as "1:05 PM". */
export function timeText(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m || +m[1] > 23 || +m[2] > 59) return "";
  const h = +m[1];
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** "8:00 AM – 2:00 PM", or just the start, or nothing. */
export function hoursText(d: Pick<SaleDetails, "start" | "end">): string {
  const a = timeText(d.start);
  const b = timeText(d.end);
  return a && b ? `${a} – ${b}` : a ? `Starts ${a}` : b ? `Until ${b}` : "";
}

/** "Main St & 2nd Ave · 12345": the where on the flyer. An exact address only when the seller typed one. */
export function whereLines(d: Pick<SaleDetails, "address" | "crossStreets" | "zip" | "area">): string[] {
  const lines: string[] = [];
  if (d.address.trim()) lines.push(d.address.trim());
  const cross = d.crossStreets.trim() ? `Near ${d.crossStreets.trim()}` : "";
  const tail = [d.area.trim(), d.zip.trim()].filter(Boolean).join(" ");
  if (cross) lines.push(cross);
  if (tail) lines.push(tail);
  return lines;
}

/** A ZIP that isn't 5 digits (or 5+4) is worth a second look; it never blocks anything. */
export const zipLooksOff = (zip: string) => zip.trim() !== "" && !/^\d{5}(-\d{4})?$/.test(zip.trim());

/** "Laptops, Phones and more" from the items' categories, in the order they first appear; empty when none. */
export function categoriesLine(categories: (string | undefined)[]): string {
  const seen = [...new Set(categories.filter((c): c is string => Boolean(c)))].slice(0, 3);
  if (seen.length === 0) return "";
  const plural = seen.map((c) => (/s$/i.test(c) ? c : `${c}s`));
  return `${plural.join(", ")} and more`;
}

/** True when the seller has started a listing draft: answered what it is, or typed a title. */
export const hasDraft = (l?: Listing) => Boolean(l?.category || l?.brand || l?.model || Object.values(l?.title ?? {}).some((t) => t?.trim()));

/**
 * What the catalog calls an item: the title of its listing draft ("Dell Latitude E6430"), the one the seller
 * typed when there is one, else the one built from the answers; with no draft, the file's name without its
 * extension.
 */
export function itemTitle(listing: Listing | undefined, fileName: string): string {
  const typed = listing && [listing.title.ebay, listing.title.facebook, ...Object.values(listing.title)].find((t) => t?.trim())?.trim();
  if (typed) return typed;
  const built = listing && (listing.category || listing.brand || listing.model) ? buildTitle(listing, "ebay").trim() : "";
  return built || fileName.replace(/\.[^./]+$/, "") || fileName;
}

/**
 * The catalog's page numbers count the cover, so they match the PDF: a cover and one page of items is
 * "Page 2 of 2". The cover itself prints no number. `index` is the item page's place, from 0.
 */
export const catalogPageCount = (itemPages: number) => (itemPages > 0 ? itemPages + 1 : 1);
export const pageLabel = (index: number, itemPages: number) => `Page ${index + 2} of ${catalogPageCount(itemPages)}`;
