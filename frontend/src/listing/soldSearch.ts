/**
 * The link to eBay's own sold search for the seller's item: sold and completed listings in the US, in the item's eBay
 * category, with the words that usually mark accessories or parts left out, a minimum price for the category, and
 * the seller's condition. We open eBay's page and show none of eBay's data ourselves. The settings live in
 * soldSearch.json, so Market research can tune them.
 */
import table from "./soldSearch.json";
import type { Category, Condition, Listing } from "./listing";

interface CategorySettings {
  category?: string;
  exclude: string[];
  minPrice: number | null;
}
const CATEGORIES = table.categories as Record<Category, CategorySettings>;
const CONDITIONS = table.conditions as Record<Condition, string[]>;

/** "128 gb" → "128GB", the way listings write it. */
const tidy = (s: string) => s.replace(/\b(\d+(?:\.\d+)?)\s*(gb|tb|mp|mm)\b/gi, (_, n: string, unit: string) => n + unit.toUpperCase()).replace(/\s+/g, " ").trim();

/** A word to leave out, as eBay reads it: one word as is, several as a quoted phrase. */
const minus = (w: string) => (w.startsWith('"') || !w.includes(" ") ? `-${w}` : `-"${w}"`);

export function soldSearchUrl(l: Pick<Listing, "category" | "category_other" | "brand" | "model" | "condition" | "tested" | "included">, title: string): string {
  const settings = l.category ? CATEGORIES[l.category] : undefined;
  const brand = l.brand?.trim() ?? "";
  const model = l.model?.trim() ?? "";
  // Brand and model, which carry the specs the seller typed (storage, edition); the title when there's no model
  let words = model ? (model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`) : title;
  if (!model && l.category === "other" && l.category_other && !words) words = l.category_other;
  words = tidy(words);
  const forParts = l.condition === "for_parts" || l.tested === "no";
  const has = (w: string) => new RegExp(`(^|\\W)${w.replace(/"/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`, "i").test(words);
  const boxed = l.included.some((x) => /box/i.test(x));
  const exclude = [...table.common.exclude, ...(settings?.exclude ?? [])].filter((w) =>
    // Never a word the seller's own item has, nor "parts" words for an item sold for parts
    !has(w) && !(forParts && table.common.forPartsKeep.includes(w)) && !(boxed && /box/.test(w)));
  const query = [words, ...[...new Set(exclude)].map(minus)].join(" ");

  const params = new URLSearchParams({ _nkw: query, LH_Sold: "1", LH_Complete: "1", LH_PrefLoc: "1" });
  if (settings?.category) params.set("_sacat", settings.category);
  if (settings?.minPrice && !forParts) params.set("_udlo", String(settings.minPrice));
  const condition = forParts ? CONDITIONS.for_parts : l.condition ? CONDITIONS[l.condition] : undefined;
  if (condition) params.set("LH_ItemCondition", condition.join("|"));
  return `https://www.ebay.com/sch/i.html?${params.toString()}`;
}
