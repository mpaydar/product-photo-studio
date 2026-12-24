/**
 * The seller's listing draft: their answers, and the title and description built from them by fixed templates.
 * No AI writes text here, and nothing is ever claimed that the seller didn't answer.
 */

export type Category = "laptop" | "phone" | "tablet" | "console" | "camera" | "headphones" | "watch" | "monitor" | "other";
export type Condition = "new_sealed" | "open_box" | "used_like_new" | "used_good" | "used_fair" | "for_parts";
export type Tested = "yes" | "issue" | "untested" | "no";
/** Poshmark was dropped (Spotlight §5): old drafts may still hold its text, which the app no longer shows. */
export type Market = "ebay" | "facebook" | "mercari" | "swappa";
export const MARKETS: Market[] = ["ebay", "facebook", "mercari", "swappa"];

/** Swappa takes phones, laptops and consoles here (UX): its tab shows only for those. */
const ON_SWAPPA: Category[] = ["phone", "laptop", "console"];

/** The marketplaces offered for this item, in tab order. */
export function marketsFor(l: Listing): Market[] {
  return MARKETS.filter((m) => m !== "swappa" || (l.category !== null && ON_SWAPPA.includes(l.category)));
}

/** Where a marketplace caps the text (Market research [X]); no number where none was found, so no warning there. */
export const LIMITS: Record<Market, { title?: number; description?: number }> = {
  ebay: { title: 80 },
  facebook: {},
  mercari: { title: 80, description: 1000 },
  swappa: {},
};

export interface Listing {
  revision: number;
  category: Category | null;
  category_other: string | null;
  guess_label: string | null;
  guess_confirmed: boolean | null;
  brand: string | null;
  model: string | null;
  condition: Condition | null;
  tested: Tested | null;
  issue_note: string | null;
  included: string[];
  /** Only the seller's own edits; the rest is built from the answers. */
  title: Partial<Record<Market, string | null>>;
  description: Partial<Record<Market, string | null>>;
  cards_done: string[];
  cards_dismissed: boolean;
  /** Read only, from the server: serials and IMEIs found in the typed fields. Warn only, never change. */
  warnings?: ListingWarning[];
}

/** A serial or IMEI the server found, by position in a field (`title.ebay`, `model`, `included.2`...). Never the text. */
export interface ListingWarning {
  field: string;
  kind: "from_photo" | "imei" | "serial";
  start: number;
  end: number;
}

export const SERIAL_WARNING =
  "This looks like a serial number or IMEI. Buyers don't need it, and it can be used to report a device as lost or to fake a warranty claim.";

/** What was found, quoted from the seller's own text for them to spot it: "“S/N: C02XK…”", at most 3, each cut at 24 characters. */
export function foundIn(text: string, warnings: Pick<ListingWarning, "start" | "end">[]): string[] {
  const seen = new Set<string>();
  for (const { start, end } of [...warnings].sort((a, b) => a.start - b.start)) {
    const part = text.slice(Math.max(0, start), Math.min(text.length, end)).trim();
    if (part) seen.add(part.length > 24 ? `${part.slice(0, 23)}…` : part);
  }
  return [...seen].slice(0, 3);
}

export const emptyListing = (): Listing => ({
  revision: 0, category: null, category_other: null, guess_label: null, guess_confirmed: null, brand: null, model: null,
  condition: null, tested: null, issue_note: null, included: [], title: {}, description: {}, cards_done: [], cards_dismissed: false,
});

/** Card 1's chips, then the rest under Other…. */
export const MAIN_CATEGORIES: Category[] = ["laptop", "phone", "tablet", "console", "camera", "headphones"];
export const MORE_CATEGORIES: Category[] = ["watch", "monitor"];

const NAMES: Record<Category, string> = {
  laptop: "Laptop", phone: "Phone", tablet: "Tablet", console: "Console", camera: "Camera", headphones: "Headphones",
  watch: "Watch", monitor: "Monitor", other: "Other",
};
export const categoryName = (c: Category) => NAMES[c];

export const BRANDS: Record<Category, string[]> = {
  laptop: ["Apple", "Dell", "HP", "Lenovo", "ASUS", "Acer"],
  phone: ["Apple", "Samsung", "Google", "Motorola", "OnePlus", "Xiaomi"],
  tablet: ["Apple", "Samsung", "Amazon", "Lenovo", "Microsoft", "Google"],
  console: ["Sony", "Nintendo", "Microsoft", "Valve", "Meta", "Sega"],
  camera: ["Canon", "Nikon", "Sony", "Fujifilm", "GoPro", "Panasonic"],
  headphones: ["Apple", "Sony", "Bose", "Beats", "Sennheiser", "JBL"],
  watch: ["Apple", "Samsung", "Garmin", "Fitbit", "Google", "Casio"],
  monitor: ["Dell", "LG", "Samsung", "ASUS", "Acer", "HP"],
  other: [],
};

export const ONLY_ITEM = "Only the item";
export const INCLUDED: Record<Category, string[]> = {
  laptop: ["Charger", "Original box", "Case", "Mouse", "Manuals"],
  phone: ["Charger", "Cable", "Original box", "Case", "Earphones"],
  tablet: ["Charger", "Cable", "Original box", "Case", "Pen", "Keyboard"],
  console: ["Controller", "Power cable", "HDMI cable", "Original box", "Games"],
  camera: ["Battery", "Charger", "Lens", "Strap", "Memory card", "Original box"],
  headphones: ["Case", "Cable", "Charger", "Original box", "Ear tips"],
  watch: ["Charger", "Band", "Original box", "Manuals"],
  monitor: ["Power cable", "Video cable", "Stand", "Original box", "Manuals"],
  other: ["Charger", "Cable", "Original box", "Manuals"],
};

export const CONDITIONS: { value: Condition; label: string }[] = [
  { value: "new_sealed", label: "New, sealed" },
  { value: "open_box", label: "Open box" },
  { value: "used_like_new", label: "Used, like new" },
  { value: "used_good", label: "Used, good" },
  { value: "used_fair", label: "Used, fair" },
  { value: "for_parts", label: "For parts / not working" },
];
export const TESTED: { value: Tested; label: string }[] = [
  { value: "yes", label: "Yes, fully" },
  { value: "issue", label: "Works, with an issue…" },
  { value: "untested", label: "Not tested" },
  { value: "no", label: "Doesn't work" },
];

/** Devices that hold the seller's accounts: the draft reminds them to reset it. */
const PERSONAL: Category[] = ["phone", "tablet", "laptop", "console", "camera", "watch"];
export const needsReset = (l: Listing) => l.category !== null && PERSONAL.includes(l.category);

/** The 5 equal parts of "Listing N% ready". Extras (brand, model, notes) never count: many items have no brand. */
export function readiness(l: Listing, photoReady: boolean): number {
  const parts = [l.category !== null, l.condition !== null, l.tested !== null, l.included.length > 0, photoReady];
  return Math.round((100 * parts.filter(Boolean).length) / parts.length);
}

/**
 * What the readiness row asks for next (Spotlight §5.1): the first missing answer, in readiness's order. Undefined
 * when everything's there. "Add your price to finish" comes once the listing has a price.
 */
export function nextStep(l: Listing, photoReady: boolean): string | undefined {
  if (l.category === null) return "Say what it is to finish";
  if (l.condition === null) return "Add the condition to finish";
  if (l.tested === null) return "Say if it's tested to finish";
  if (l.included.length === 0) return "Add what's included to finish";
  if (!photoReady) return "The photo is almost ready";
  return undefined;
}

/** The detector's word as a listing category, or null for classes that aren't something to sell here. */
export function categoryOfGuess(category: string | null | undefined): Category | null {
  return category && (Object.keys(NAMES) as string[]).includes(category) && category !== "other" ? (category as Category) : null;
}

const itemWord = (l: Listing) => (l.category === "other" ? l.category_other?.trim() || "" : l.category ? NAMES[l.category] : "");

/**
 * What the header calls the item (Spotlight §4): brand and model ("Nintendo Switch"), else what it is
 * ("Laptop"), else "Untitled item". Never the file's name.
 */
export function itemName(l: Listing | undefined): string {
  if (!l) return "Untitled item";
  const name = [l.brand, l.model].map((s) => s?.trim()).filter(Boolean).join(" ");
  return name || itemWord(l) || "Untitled item";
}

export const TITLE_LIMIT = 80;

/**
 * `{Brand} {Model} {Category} – {Included}`, shortened from the end to fit. No condition words: eBay's own
 * guides put condition in the item specifics, so the characters go to what identifies the item. Only
 * "For Parts" stays, so nobody buys a broken one by its title.
 */
export function buildTitle(l: Listing, market?: string): string {
  if (market === "facebook" || market === "offerup") return shortTitle(l);
  const name = [l.brand, l.model, itemWord(l)].map((s) => s?.trim()).filter(Boolean).join(" ");
  const forParts = l.condition === "for_parts" || l.tested === "no";
  const extras = l.included.filter((i) => i !== ONLY_ITEM);
  const included = extras.length > 0 ? `With ${extras.join(", ")}` : "";
  const parts = [forParts ? `For Parts: ${name}` : name, included].filter(Boolean);
  // Drop whole parts from the end first, then cut the name itself at a word
  while (parts.length > 1 && parts.join(" – ").length > TITLE_LIMIT) parts.pop();
  let title = parts.join(" – ");
  if (title.length > TITLE_LIMIT) title = title.slice(0, TITLE_LIMIT).replace(/\s+\S*$/, "");
  return title;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export const SHORT_TITLE = 50;
/**
 * Facebook (and OfferUp): short and friendly, in sentence case: "Lenovo ThinkPad T480 laptop with charger". No
 * condition words (Facebook has its own field), no dashes. Over about 50, "with …" goes first, then the kind.
 * Facebook's conditions have no "for parts", so that one stays, as "For parts:".
 */
function shortTitle(l: Listing): string {
  const kind = lower(itemWord(l).trim());
  const main = l.included.find((i) => i !== ONLY_ITEM)?.trim();
  const brandModel = [l.brand, l.model].map((s) => s?.trim()).filter(Boolean).join(" ");
  const forParts = l.condition === "for_parts" || l.tested === "no";
  const parts = [forParts ? "For parts:" : "", brandModel, kind, main ? `with ${lower(main)}` : ""];
  const say = () => {
    const text = parts.filter(Boolean).join(" ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  if (say().length > SHORT_TITLE) parts[3] = "";
  if (say().length > SHORT_TITLE && brandModel) parts[2] = "";
  const title = say();
  return title.length > SHORT_TITLE ? title.slice(0, SHORT_TITLE).replace(/\s+\S*$/, "") : title;
}
const listOf = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Plain and honest: only what the seller answered. */
export function buildDescription(l: Listing): string {
  const name = [l.brand, l.model, lower(itemWord(l))].map((s) => s?.trim()).filter(Boolean).join(" ");
  const item = lower(itemWord(l)) || "item";
  const forParts = l.condition === "for_parts" || l.tested === "no";
  const out: string[] = [];
  // It opens with the item, but for parts says so first: buyers skim the first line (previews show only that)
  if (forParts) out.push("For parts / not working.");
  if (name) out.push(`${name.charAt(0).toUpperCase()}${name.slice(1)}.`);
  if (l.tested === "yes" && !forParts) out.push("Tested: turns on and works.");
  const condition = CONDITIONS.find((c) => c.value === l.condition);
  if (condition && !forParts) out.push(`Condition: ${lower(condition.label)}.`);
  if (l.tested === "yes") {
    // Said first
  } else if (l.tested === "issue") out.push(l.issue_note?.trim() ? `Works, with one issue: ${l.issue_note.trim().replace(/\.$/, "")}.` : "Works, with one issue.");
  else if (l.tested === "untested") out.push("Not tested; sold as is.");
  else if (l.tested === "no") out.push("Does not work; sold for parts.");
  const extras = l.included.filter((i) => i !== ONLY_ITEM).map(lower);
  if (l.included.includes(ONLY_ITEM) && extras.length === 0) out.push(`Included: the ${item} only.`);
  else if (extras.length > 0) out.push(`Included: the ${item} and its ${listOf(extras)}.`);
  if (l.included.length > 0) out.push("Anything not listed is not included.");
  out.push("The photos show the actual item.");
  return out.join(" ");
}

/** The condition in each marketplace's own terms; null where it has none. */
export function marketCondition(market: Market, c: Condition | null): { value: string; note?: string } | null {
  if (!c) return null;
  if (market === "ebay") {
    const map: Record<Condition, { value: string; note?: string }> = {
      new_sealed: { value: "New" }, open_box: { value: "Open box" }, used_like_new: { value: "Used", note: "Like new" },
      used_good: { value: "Used", note: "Good" }, used_fair: { value: "Used", note: "Fair" }, for_parts: { value: "For parts or not working" },
    };
    return map[c];
  }
  if (market === "facebook") {
    const map: Record<Condition, string> = {
      new_sealed: "New", open_box: "Used – Like New", used_like_new: "Used – Like New", used_good: "Used – Good", used_fair: "Used – Fair", for_parts: "Used – Fair",
    };
    return { value: map[c] };
  }
  if (market === "mercari") {
    // Mercari's own five; a broken item is Poor, said plainly in the description
    const map: Record<Condition, string> = {
      new_sealed: "New", open_box: "Like New", used_like_new: "Like New", used_good: "Good", used_fair: "Fair", for_parts: "Poor",
    };
    return { value: map[c] };
  }
  // Swappa sells working devices only, with no cracked glass or water damage: no condition for a broken one.
  // New is factory-sealed only, so open box is Mint (Market research, swappa.com/about/conditions)
  const map: Record<Condition, string | null> = {
    new_sealed: "New", open_box: "Mint", used_like_new: "Mint", used_good: "Good", used_fair: "Fair", for_parts: null,
  };
  return map[c] ? { value: map[c] } : null;
}

export { soldSearchUrl } from "./soldSearch";

/** The cards, in their fixed order. */
export const CARDS = ["what", "brand", "condition", "tested", "included"] as const;
export type CardId = (typeof CARDS)[number];

/**
 * Whether a card still needs an answer. The brand and the model are optional: asked once, never again. An issue
 * nobody named is only half an answer, until the seller types it or goes on without (Next or Skip).
 */
function isOpen(l: Listing, card: CardId): boolean {
  const done = l.cards_done.includes(card);
  switch (card) {
    case "what": return l.category === null;
    case "brand": return !done && !(l.brand && l.model?.trim());
    case "condition": return l.condition === null;
    case "tested": return l.tested === null || (!done && l.tested === "issue" && !l.issue_note?.trim());
    case "included": return l.included.length === 0;
  }
}
/** The next card after this one that still needs an answer. */
export function nextCard(l: Listing, after = -1): number | undefined {
  const at = CARDS.findIndex((c, i) => i > after && isOpen(l, c));
  return at < 0 ? undefined : at;
}
/** Where the questions start, or go on when the seller comes back. */
export const firstCard = (l: Listing | undefined): number => (l && nextCard(l)) ?? 0;
/** How many questions are neither answered nor skipped. */
export const cardsLeft = (l: Listing): number => CARDS.filter((c) => isOpen(l, c) && !l.cards_done.includes(c)).length;
/** cards_done after an answer: finished, or only half given, which also takes back an earlier skip. */
export const doneAfter = (done: string[], card: CardId, finished: boolean): string[] =>
  finished ? (done.includes(card) ? done : [...done, card]) : done.filter((c) => c !== card);

/**
 * How long the draft is kept, in the seller's words: the date from the server's expires_at, and how long opening the
 * photo again adds, from the server's setting. Never a guessed number.
 */
export function keptLines(expiresAt: number | undefined, retentionHours: number | undefined, now = new Date()): { kept?: string; more?: string; short?: string } {
  // Under two days it's said in hours, so 24 never reads as "1 days"
  const length = retentionHours ? (retentionHours < 48 ? { n: Math.round(retentionHours), unit: "hour" } : { n: Math.round(retentionHours / 24), unit: "day" }) : undefined;
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  const span = length && plural(length.n, length.unit);
  const more = length && `Opening the photo again keeps it ${length.n} more ${length.unit}${length.n === 1 ? "" : "s"}.`;
  if (expiresAt !== undefined && !Number.isNaN(expiresAt)) {
    const date = new Date(expiresAt);
    const label = date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
    return { kept: `Kept with this photo until ${label}. Copy it into your listing before then.`, more, short: `Kept until ${label}` };
  }
  if (span) return { kept: `Kept with this photo for ${span}. Copy it into your listing before then.`, more, short: `Kept for ${span}` };
  return {};
}
