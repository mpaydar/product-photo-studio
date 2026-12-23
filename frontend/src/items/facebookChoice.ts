import { facebookPick, listingOrder, type Item } from "./shots";

/**
 * B9: Facebook's 7, as the Items screen shows them and Save all saves them. The seller's own choice is kept per
 * item in this browser; a seller who arranged the photos gets their first 7; otherwise the most useful 7.
 */
export const FB_LIMIT = 7;
const key = (id: string) => `studio.item.facebook.${id}`;

function chosen(id: string): string[] | undefined {
  try {
    const raw = localStorage.getItem(key(id));
    const ids = raw ? (JSON.parse(raw) as unknown) : undefined;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : undefined;
  } catch {
    return undefined;
  }
}

export function keepFacebookChoice(id: string, ids: string[] | undefined) {
  try {
    if (ids) localStorage.setItem(key(id), JSON.stringify(ids));
    else localStorage.removeItem(key(id));
  } catch {
    // Not kept
  }
}

/**
 * The photos Facebook gets, in listing order. `pick` is true when they are facebookPick's most useful ones, false
 * when the seller's own choice or arrangement decided.
 */
export function facebookChoice(item: Item): { photos: string[]; pick: boolean } {
  const mine = chosen(item.id)?.filter((id) => item.photo_ids.includes(id));
  if (mine?.length) return { photos: listingOrder(item).filter((id) => mine.includes(id)).slice(0, FB_LIMIT), pick: false };
  return { photos: facebookPick(item, FB_LIMIT), pick: !item.custom_order };
}

/** The photos Facebook gets, in listing order: the seller's choice (photos still on the item), else facebookPick. */
export const facebookPhotos = (item: Item): string[] => facebookChoice(item).photos;

/** The rest go to "extra", never dropped. */
export const facebookExtra = (item: Item): string[] => {
  const pick = facebookPhotos(item);
  return listingOrder(item).filter((id) => !pick.includes(id));
};
