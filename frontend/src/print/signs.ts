/**
 * Price tags and yard signs for a garage sale, as plain data. Like the catalog, nothing here makes up a
 * price: a tag shows only what the seller typed, or a blank line to write on.
 */
import qrcode from "qrcode-generator";
import { priceText, shorten, type SaleDetails } from "./plan";

/** Tag sizes on a US Letter sheet. Every size in inches, so the printed tags are exactly this big. */
export const TAG_SIZES = {
  "2x1": { label: '2 × 1 in', cols: 3, rows: 10, w: 2, h: 1, title: 28 },
  "2x2": { label: '2 × 2 in', cols: 4, rows: 5, w: 2, h: 2, title: 48 },
} as const;
export type TagSize = keyof typeof TAG_SIZES;

export const perSheet = (size: TagSize) => TAG_SIZES[size].cols * TAG_SIZES[size].rows;

export interface Tag {
  /** The item's key, or "" for a blank tag that fills out the last sheet. */
  key: string;
  title: string;
  /** The seller's typed price as it prints, or "" for a line to write on. */
  price: string;
}

/**
 * The items as sheets of tags, in the seller's order. The last sheet is filled out with blank tags to write
 * on, and with no items at all there is still one sheet of blank tags.
 */
export function tagSheets(items: { key: string; title: string; price: string }[], size: TagSize): Tag[][] {
  const per = perSheet(size);
  const tags: Tag[] = items.map((i) => ({ key: i.key, title: shorten(i.title, TAG_SIZES[size].title), price: priceText(i.price) }));
  const sheets = Math.max(1, Math.ceil(tags.length / per));
  while (tags.length < sheets * per) tags.push({ key: "", title: "", price: "" });
  return Array.from({ length: sheets }, (_, s) => tags.slice(s * per, (s + 1) * per));
}

export type Arrow = "left" | "right" | "straight";
export const ARROWS: { id: Arrow; label: string }[] = [
  { id: "left", label: "← Left" },
  { id: "straight", label: "↑ Straight" },
  { id: "right", label: "Right →" },
];

/** "2026-12-27" as "SUN DEC 27": short enough to read from a car. */
export function signDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).replace(/,/g, "").toUpperCase();
}

/** "08:00" as "8 AM", "13:30" as "1:30 PM". */
function signTime(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m || +m[1] > 23 || +m[2] > 59) return "";
  const h = +m[1];
  return `${h % 12 || 12}${m[2] === "00" ? "" : `:${m[2]}`} ${h < 12 ? "AM" : "PM"}`;
}

/** "8 AM – 2 PM", or just one end, or nothing. */
export function signHours(d: Pick<SaleDetails, "start" | "end">): string {
  const a = signTime(d.start);
  const b = signTime(d.end);
  return a && b ? `${a} – ${b}` : a ? `FROM ${a}` : b ? `UNTIL ${b}` : "";
}

/** The sign's where: the exact address only when the seller typed one and ticked "Show exact address". */
export function signWhere(d: Pick<SaleDetails, "address" | "showAddress" | "crossStreets">): { address: string; cross: string } {
  return {
    address: d.showAddress === true ? d.address.trim() : "",
    cross: d.crossStreets.trim(),
  };
}

export const signHeadline = (typed: string) => typed.trim() || "GARAGE SALE";

/** The link as the QR code holds it: what the seller typed, with https:// in front when it has no scheme. */
export function qrTarget(typed: string): string {
  const t = typed.trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/** The QR code's dark cells for a link, or null when there is no link (or it is too long for a QR code). */
export function qrCells(typed: string): { n: number; dark: [number, number][] } | null {
  const text = qrTarget(typed);
  if (!text) return null;
  try {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const dark: [number, number][] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark.push([c, r]);
    return { n, dark };
  } catch {
    return null;
  }
}
