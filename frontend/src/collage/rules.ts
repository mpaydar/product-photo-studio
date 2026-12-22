/**
 * Marketplace rule notes for collages (ux-marketplace-rules-2026-12-21.md). The rules come from the server's
 * GET /api/rules, so a changed rule needs no new app. Rules only warn: nothing here ever stops a save.
 */
import type { PictureState } from "./pictureState";

export type Market = "ebay" | "facebook" | "other";

export interface Rule {
  id: string;
  marketplace: string;
  source: "official" | "reported";
  name: string;
  rule: string;
  quote: string | null;
  applies_to: string[];
  url: string;
  checked: string;
  matches?: string[];
  /** "Why this matters", in plain words. Official rules only. */
  why?: string;
}

export interface RulesList {
  rules: Rule[];
  patterns: Record<string, string>;
}

export interface Broken {
  rule: Rule;
  /** "2 labels would break it." */
  what: string;
  count: number;
}

/** What a picture has that rules are about. */
export interface Parts {
  labels: string[];
  texts: string[];
  frames: number;
}

function parts(picture: PictureState): Parts {
  const bg = JSON.stringify(picture.background);
  return {
    labels: picture.layers.flatMap((l) => (l.label ? [l.label.text] : [])),
    texts: picture.texts.map((t) => t.text),
    // A coloured panel behind a cut-out photo, in a colour other than the collage's own background
    frames: picture.layers.filter((l) => l.edit.source.removeBackground && l.edit.background.kind !== "transparent" && JSON.stringify(l.edit.background) !== bg).length,
  };
}

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? `This ${one}` : `${n} ${many}`);

/** The words that name what was found, phone number first. */
const FOUND: Record<string, string> = { phone: "a phone number", email: "an email address", web: "a web address" };

/**
 * One entry per rule of the chosen marketplace that this collage would break, the most serious first:
 * official rules before reports, at most two (the sheet adds "and N more").
 */
export function brokenRules(picture: PictureState, list: RulesList | undefined, market: Market): Broken[] {
  return brokenParts(parts(picture), list, market);
}

/** The same for a single photo, whose only added things are its texts. */
export const brokenTexts = (texts: string[], list: RulesList | undefined, market: Market) =>
  brokenParts({ labels: [], texts: texts.filter((t) => t.trim()), frames: 0 }, list, market);

function brokenParts(p: Parts, list: RulesList | undefined, market: Market): Broken[] {
  if (!list || market === "other") return [];
  const words = [...p.labels.map((t) => ({ t, kind: "label" })), ...p.texts.map((t) => ({ t, kind: "text" }))];
  const out: Broken[] = [];
  for (const rule of list.rules) {
    if (rule.marketplace !== market) continue;
    let count = 0;
    let what = "";
    if (rule.applies_to.includes("contact")) {
      const found = new Set<string>();
      const hits = words.filter(({ t }) => (rule.matches ?? []).some((m) => {
        const pattern = list.patterns[m];
        if (!pattern) return false;
        try {
          const hit = new RegExp(pattern, "i").test(t);
          if (hit) found.add(m);
          return hit;
        } catch {
          return false;
        }
      }));
      count = hits.length;
      const first = (rule.matches ?? []).find((m) => found.has(m));
      what = count === 1 ? `This ${hits[0]?.kind ?? "label"} has ${FOUND[first ?? ""] ?? "contact details"}.` : `${count} ${hits.every((h) => h.kind === "text") ? "texts" : "labels"} have contact details.`;
    } else {
      const labels = rule.applies_to.includes("label") ? p.labels.length : 0;
      const texts = rule.applies_to.includes("text") ? p.texts.length : 0;
      const frames = rule.applies_to.includes("frame") ? p.frames : 0;
      count = labels + texts + frames;
      if (count === 0) continue;
      const thing = frames === count ? "frame" : texts === count ? "text" : "label";
      what = `${plural(count, thing)} would break it.`;
    }
    if (count > 0) out.push({ rule, what, count });
  }
  return out.sort((a, b) => Number(a.rule.source !== "official") - Number(b.rule.source !== "official"));
}

/** The note's first sentence: "eBay picture policy: no added text." Reports say who reports them. */
export function ruleLine(b: Broken): string {
  if (b.rule.source === "reported") return `Reported by sellers: ${b.rule.rule}.`;
  return `${b.rule.name}: ${b.rule.rule}.`;
}

/**
 * "Why this matters", in plain words, from the rule's own page. A report's line is only a seller tip, said so;
 * a rule without a checked line shows none.
 */
export function whyLine(rule: Rule): { label?: string; text: string } | undefined {
  const text = rule.why?.trim();
  if (!text) return undefined;
  if (rule.source === "official") return { text };
  // Only reports with a tip of their own reach here (Facebook's); Amazon's report has none
  const where = rule.marketplace === "facebook" ? "Facebook" : rule.marketplace;
  return { label: `Seller tip, not a ${where} rule:`, text };
}

/** "Read the rule on ebay.com", named after where it goes. */
export function ruleLink(rule: Rule): string {
  if (rule.source === "reported") return "Where this comes from";
  try {
    return `Read the rule on ${new URL(rule.url).hostname.replace(/^www\./, "")}`;
  } catch {
    return "Read the rule";
  }
}

/**
 * The eBay-safe copy: without labels, text layers and coloured panels. Keeps the layout, gaps in the
 * background colour, covers, cutouts and light. The collage itself is never changed.
 */
export function safeCopy(picture: PictureState): PictureState {
  const bg = JSON.stringify(picture.background);
  return {
    ...picture,
    texts: [],
    layers: picture.layers.map((l) => ({
      ...l,
      label: null,
      edit: l.edit.source.removeBackground && l.edit.background.kind !== "transparent" && JSON.stringify(l.edit.background) !== bg
        ? { ...l.edit, background: { kind: "transparent" } }
        : l.edit,
    })),
  };
}

/** After the safe copy: what was left out that the buyer should still hear about, in the label's own words. */
export function safeCopyNote(picture: PictureState): string {
  const left = parts(picture).labels.filter((t) => /scratch|dent|crack|chip|broken|missing|damage|stain|wear|worn|not work|for parts|as is/i.test(t));
  const mention = left.length > 0 ? ` Mention "${left[0]}" in your description; the label isn't in this copy.` : "";
  return `Saved a copy without labels and frames.${mention} Text that is part of the photo stays.`;
}

const MARKET_KEY = "studio.marketplace";
/** The last choice, remembered for every later collage. */
export function lastMarket(): Market | undefined {
  try {
    const v = localStorage.getItem(MARKET_KEY);
    return v === "ebay" || v === "facebook" || v === "other" ? v : undefined;
  } catch {
    return undefined;
  }
}
export function rememberMarket(m: Market) {
  try {
    localStorage.setItem(MARKET_KEY, m);
  } catch {
    // Storage full: only the choice is forgotten
  }
}

/** Collage sizes from the spec: 1200 on the short side, 1600 on the long side; eBay 1600 on the long side. */
export function saveSize(shape: { width: number; height: number }, market: Market): { width: number; height: number } {
  const ratio = shape.width / shape.height;
  const long = 1600;
  const short = market === "ebay" && Math.abs(ratio - 1) < 0.01 ? 1600 : 1200;
  if (Math.abs(ratio - 1) < 0.01) return { width: short, height: short };
  return ratio > 1 ? { width: long, height: Math.round(long / ratio) } : { width: Math.round(long * ratio), height: long };
}
