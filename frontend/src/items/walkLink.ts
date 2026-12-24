/**
 * The walk lives in the address: "#/item/<id>" is the item page, "#/item/<id>/walk?shot=<id>" the walk at that
 * shot (no shot: from the first missing one). Take pushes the walk's address, Back or Close return to the item's,
 * a link to another shot moves the open walk there, and a reload shows what the address says.
 */
export const itemHash = (itemId: string) => `#/item/${itemId}`;
export const walkHash = (itemId: string, shot?: string) => `${itemHash(itemId)}/walk${shot ? `?shot=${encodeURIComponent(shot)}` : ""}`;

/** "/item/<id>[/walk?shot=…]" (the hash without "#"): the item, and the walk's shot when the walk is open ("" = first missing). */
export function itemRoute(route: string): { itemId: string; walkFrom?: string } | undefined {
  if (!route.startsWith("/item/")) return undefined;
  const [path, query = ""] = route.slice("/item/".length).split("?");
  const [id, mode] = path.split("/");
  if (!id) return undefined;
  return { itemId: id, walkFrom: mode === "walk" ? (new URLSearchParams(query).get("shot") ?? "") : undefined };
}

/**
 * Closing the walk: back to the item's address. When the address is still the one this page's own Take pushed,
 * that's one step back (so Back after it doesn't leave the item); after a link or a reload, it's replaced.
 */
export const closeBy = (openedHere: boolean): "back" | "replace" => (openedHere ? "back" : "replace");
