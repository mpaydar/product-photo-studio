import { buildDescription, buildTitle, categoryName, marketCondition, type Listing, type Market } from "./listing";

/** eBay's item specifics from the draft, as the listing sheet shows them. Other marketplaces have none. */
export function specificsOf(listing: Listing, market: Market): [string, string][] {
  if (market !== "ebay") return [];
  const condition = marketCondition(market, listing.condition);
  return ([
    ["Brand", listing.brand],
    ["Model", listing.model],
    ["Type", listing.category === "other" ? listing.category_other : listing.category && categoryName(listing.category)],
    ["Condition", condition?.value],
    ["Condition note", condition?.note],
  ].filter(([, v]) => v) as [string, string][]);
}

/**
 * The whole listing as plain text, for "Copy listing" and the .txt beside a saved photo: the title, the
 * condition with its note, the specifics as "Name: value" lines, and the description. The seller's own
 * title and description win over the built ones.
 */
export function listingText(listing: Listing, market: Market = "ebay"): string {
  const title = listing.title[market] ?? buildTitle(listing, market);
  const description = listing.description[market] ?? buildDescription(listing);
  const condition = marketCondition(market, listing.condition);
  const specifics = specificsOf(listing, market).filter(([k]) => k !== "Condition" && k !== "Condition note");
  const parts = [
    title,
    // One line, as Facebook's: "Condition: Used – Good"
    condition && `Condition: ${[condition.value, condition.note].filter(Boolean).join(" – ")}`,
    specifics.map(([k, v]) => `${k}: ${v}`).join("\n"),
    description,
  ];
  return parts.filter((p) => p?.trim()).join("\n\n") + "\n";
}
