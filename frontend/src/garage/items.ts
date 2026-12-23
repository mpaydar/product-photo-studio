import { buildTitle, CONDITIONS, ONLY_ITEM, type Listing } from "../listing/listing";
import { itemStem } from "../studio/saveAll";

/** One thing for sale: the photos that share a listing draft (as Save all groups them), or a photo on its own. */
export interface GarageCandidate<P extends { key: string } = { key: string }> {
  /** "item:dell-latitude-7490", or "photo:<key>" for a photo with no draft. */
  key: string;
  photos: P[];
  listing?: Listing;
}

const hasDraft = (l: Listing | undefined): l is Listing => Boolean(l?.category || l?.brand || l?.model);

/** The seller's photos as items, in the grid's order. */
export function garageCandidates<P extends { key: string }>(photos: P[], listingOf: (photo: P) => Listing | undefined): GarageCandidate<P>[] {
  const out: GarageCandidate<P>[] = [];
  for (const photo of photos) {
    const listing = listingOf(photo);
    const stem = hasDraft(listing) ? itemStem(listing) : "";
    const key = stem ? `item:${stem}` : `photo:${photo.key}`;
    const same = out.find((c) => c.key === key);
    if (same) same.photos.push(photo);
    else out.push({ key, photos: [photo], listing: hasDraft(listing) ? listing : undefined });
  }
  return out;
}

/** The draft's short Facebook-style title, or the seller's own Facebook title; "" with no draft (never a file name). */
export function draftTitle(listing: Listing | undefined): string {
  if (!hasDraft(listing)) return "";
  return listing.title.facebook?.trim() || buildTitle(listing, "facebook");
}

const sentence = (s: string) => (s ? `${s.charAt(0).toUpperCase()}${s.slice(1).replace(/\.$/, "")}.` : "");

/** A line or two from the seller's answers: "Used, good. Tested, works. With charger and case." Never more than they said. */
export function draftDescription(listing: Listing | undefined): string {
  if (!listing) return "";
  const forParts = listing.condition === "for_parts" || listing.tested === "no";
  const out: string[] = [];
  if (forParts) out.push("For parts / not working.");
  else {
    const condition = CONDITIONS.find((c) => c.value === listing.condition);
    if (condition) out.push(sentence(condition.label));
    if (listing.tested === "yes") out.push("Tested, works.");
    else if (listing.tested === "issue") out.push(sentence(listing.issue_note?.trim() ? `Works, with one issue: ${listing.issue_note.trim()}` : "Works, with one issue"));
    else if (listing.tested === "untested") out.push("Not tested.");
  }
  const extras = listing.included.filter((i) => i !== ONLY_ITEM).map((i) => i.toLowerCase());
  if (extras.length > 0) out.push(sentence(`With ${extras.length === 1 ? extras[0] : `${extras.slice(0, -1).join(", ")} and ${extras.at(-1)}`}`));
  return out.join(" ");
}
