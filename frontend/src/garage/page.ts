/**
 * The garage-sale page: one static HTML document made here in the browser, with nothing to fetch. No scripts, inline
 * CSS only, every photo embedded as a data URL, every piece of text escaped. Nothing is hosted or sent anywhere: the
 * seller previews it and downloads the file.
 *
 * Address safety (the team's garage-sale research): only the cross streets and ZIP by default; the exact address only
 * when the seller typed one and chose to show it. No payment handles. The only price is the seller's own.
 */

export interface GarageSale {
  title: string;
  /** "2027-01-09"; the end date is optional, for a one-day sale. */
  startDate: string;
  endDate: string;
  /** "08:00" */
  startTime: string;
  endTime: string;
  crossStreets: string;
  zip: string;
  /** Typed by the seller; shown only with showExactAddress. */
  exactAddress: string;
  showExactAddress: boolean;
  payments: Payment[];
  rainOrShine: boolean;
  noEarlyBirds: boolean;
  notes: string;
}

export interface GarageItem {
  title: string;
  description: string;
  /** The seller's own asking price, as typed. Blank shows no price. */
  price: string;
  /** A data:image URL, or none. */
  photo?: string;
}

/** The ways to pay a seller can tick. Names only: there's no field for a handle or a link. */
export const PAYMENTS = ["Cash", "Card", "Venmo", "Zelle", "Cash App", "PayPal", "Apple Pay"] as const;
export type Payment = (typeof PAYMENTS)[number];

export const DEFAULT_TITLE = "Garage sale";

export const emptySale = (): GarageSale => ({
  title: DEFAULT_TITLE, startDate: "", endDate: "", startTime: "", endTime: "", crossStreets: "", zip: "",
  exactAddress: "", showExactAddress: false, payments: ["Cash"], rainOrShine: false, noEarlyBirds: false, notes: "",
});

/** Text as HTML text or a quoted attribute value: nothing in it can become markup. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** The address rule: the exact address only when the seller typed one AND chose to show it. */
export function shownAddress(sale: Pick<GarageSale, "exactAddress" | "showExactAddress">): string | undefined {
  const typed = sale.exactAddress.trim();
  return sale.showExactAddress && typed ? typed : undefined;
}

/**
 * Payment handles and links the seller may have typed in free text ("@name", "$cashtag", "venmo.com/u/name"). The page
 * leaves them out, so a stranger gets no account to send fake payment requests to; the form says so before.
 */
const HANDLE = /(^|[\s(,;])(?:[@$][A-Za-z][\w.-]*|(?:https?:\/\/|www\.)\S+|[\w-]+(?:\.[\w-]+)*\.(?:com|me|app|net|org|io|co)\/\S*)/g;
export const findHandles = (text: string): string[] => [...text.matchAll(HANDLE)].map((m) => m[0].slice(m[1].length));
export const withoutHandles = (text: string): string =>
  text.replace(HANDLE, "$1").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([,.;:!?])/g, "$1").trim();

/** The seller's price as shown: "$25", "$7.50"; blank for no price, or for one with no digits in it. */
export function priceText(typed: string): string {
  const cleaned = typed.replace(/[^\d.,]/g, "").replace(/^[.,]+|[.,]+$/g, "");
  return /\d/.test(cleaned) ? `$${cleaned}` : "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "2027-01-09" → "Sat, Jan 9", the same in every time zone; "" for anything else. */
export function dayText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return "";
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(m[3])) return "";
  return `${DAYS[date.getUTCDay()]}, ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** "08:30" → "8:30 AM", "14:00" → "2 PM"; "" for anything else. */
export function timeText(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return "";
  const h = Number(m[1]);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m[2] === "00" ? "" : `:${m[2]}`} ${h < 12 ? "AM" : "PM"}`;
}

/** "Sat, Jan 9 – Sun, Jan 10 · 8 AM – 2 PM", with whatever parts the seller filled in. */
export function whenText(sale: Pick<GarageSale, "startDate" | "endDate" | "startTime" | "endTime">): string {
  const start = dayText(sale.startDate);
  const end = dayText(sale.endDate);
  const days = start && end && end !== start ? `${start} – ${end}` : start || end;
  const from = timeText(sale.startTime);
  const to = timeText(sale.endTime);
  const hours = from && to ? `${from} – ${to}` : from ? `From ${from}` : to ? `Until ${to}` : "";
  return [days, hours].filter(Boolean).join(" · ");
}

/** The place, by the address rule: "Near Elm St & 3rd Ave · 94110", or the exact address before it when allowed. */
export function whereLines(sale: GarageSale): string[] {
  const near = [sale.crossStreets.trim() && `Near ${sale.crossStreets.trim()}`, sale.zip.trim()].filter(Boolean).join(" · ");
  return [shownAddress(sale), near].filter((line): line is string => Boolean(line));
}

/** Only photos embedded in the page itself; anything else (a link, a blob: URL) is left out. */
const EMBEDDED = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

const lines = (s: string) => withoutHandles(s).split(/\r?\n/).map((l) => escapeHtml(l.trim())).filter(Boolean).join("<br>");

const CSS = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#eef0f3;color:#14161a;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:16px}
header{background:#fff;border-radius:18px;padding:20px 18px;margin-bottom:16px}
h1{margin:0 0 8px;font-size:30px;line-height:1.1;letter-spacing:-.01em;overflow-wrap:anywhere}
.when{margin:0 0 4px;font-size:18px;font-weight:700}
.where{margin:0;color:#14161a}
.tags{display:flex;flex-wrap:wrap;gap:8px;list-style:none;margin:14px 0 0;padding:0}
.tags li{background:#e6edff;color:#1f4fe0;border-radius:999px;padding:4px 12px;font-size:14px;font-weight:600}
.pay{margin:12px 0 0;color:#565c66}
.notes{margin:12px 0 0;overflow-wrap:anywhere}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;list-style:none;margin:0;padding:0}
.item{background:#fff;border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
.item img{display:block;width:100%;aspect-ratio:1;object-fit:contain;background:#fff}
.nophoto{aspect-ratio:1;background:#d9dde3}
.body{padding:10px 12px 12px;display:flex;flex-direction:column;gap:4px;flex:1}
h2{margin:0;font-size:16px;line-height:1.25;overflow-wrap:anywhere}
.desc{margin:0;font-size:14px;color:#565c66;overflow-wrap:anywhere}
.price{margin:auto 0 0;padding-top:4px;font-size:18px;font-weight:800}
.empty{color:#565c66;text-align:center;padding:24px}
@media (min-width:640px){.wrap{padding:24px}h1{font-size:40px}.grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}}
@media (min-width:1024px){.grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media print{body{background:#fff}header,.item{border:1px solid #d9dde3}}
`.trim().replace(/\n/g, "");

/** The whole page, one self-contained HTML document. */
export function buildGaragePage(sale: GarageSale, items: GarageItem[]): string {
  const title = withoutHandles(sale.title) || DEFAULT_TITLE;
  const when = whenText(sale);
  const where = whereLines({ ...sale, exactAddress: withoutHandles(sale.exactAddress), crossStreets: withoutHandles(sale.crossStreets), zip: withoutHandles(sale.zip) });
  const tags = [sale.rainOrShine && "Rain or shine", sale.noEarlyBirds && "No early birds, please"].filter((t): t is string => Boolean(t));
  const payments = PAYMENTS.filter((p) => sale.payments.includes(p));
  const notes = lines(sale.notes);

  const head = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    // Belt and braces: even if something slipped in, the page could load nothing and run nothing
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`,
    '<meta name="referrer" content="no-referrer">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${CSS}</style>`,
    "</head>",
  ];
  const header = [
    "<header>",
    `<h1>${escapeHtml(title)}</h1>`,
    when && `<p class="when">${escapeHtml(when)}</p>`,
    ...where.map((line) => `<p class="where">${escapeHtml(line)}</p>`),
    tags.length > 0 && `<ul class="tags">${tags.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>`,
    payments.length > 0 && `<p class="pay">Payment: ${escapeHtml(payments.join(", "))}</p>`,
    notes && `<p class="notes">${notes}</p>`,
    "</header>",
  ];
  const cards = items.map((item, i) => {
    const name = withoutHandles(item.title) || `Item ${i + 1}`;
    const photo = item.photo && EMBEDDED.test(item.photo) ? `<img src="${escapeHtml(item.photo)}" alt="${escapeHtml(name)}">` : '<div class="nophoto"></div>';
    const desc = lines(item.description);
    const price = priceText(item.price);
    return [
      '<li class="item">',
      photo,
      '<div class="body">',
      `<h2>${escapeHtml(name)}</h2>`,
      desc && `<p class="desc">${desc}</p>`,
      price && `<p class="price">${escapeHtml(price)}</p>`,
      "</div>",
      "</li>",
    ].filter(Boolean).join("");
  });
  const body = [
    "<body>",
    '<div class="wrap">',
    ...header,
    "<main>",
    cards.length > 0 ? `<ul class="grid">${cards.join("")}</ul>` : '<p class="empty">More items at the sale.</p>',
    "</main>",
    "</div>",
    "</body>",
    "</html>",
  ];
  return [...head, ...body].filter(Boolean).join("\n");
}

/** "garage-sale-2027-01-09.html", by the sale's first day when there is one. */
export function pageFileName(sale: Pick<GarageSale, "startDate">): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(sale.startDate) ? `garage-sale-${sale.startDate}.html` : "garage-sale.html";
}
