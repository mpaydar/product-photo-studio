import { splitReviewOn } from "../lib/flags";
import { onDemand } from "../lib/onDemand";

/** Everything Home doesn't show first, fetched when it's needed or once Home is idle. */
const opening = (what: string) => <p className="p-6 text-muted">Opening your {what}…</p>;

export const EditorScreen = onDemand(() => import("./EditorScreen").then((m) => m.EditorScreen), opening("photo"));
export const CollageRoute = onDemand(() => import("../collage/CollageScreen").then((m) => m.CollageRoute), opening("collage"));
export const ItemScreen = onDemand(() => import("../items/ItemScreen").then((m) => m.ItemScreen), opening("item"));
export const SplitRoute = onDemand(() => import("../split/SplitScreen").then((m) => m.SplitRoute), opening("photo"));
export const GarageScreen = onDemand(() => import("../garage/GarageScreen").then((m) => m.GarageScreen), opening("photos"));
export const ItemCards = onDemand(() => import("../items/ItemCards").then((m) => m.ItemCards));
export const SaveAllBar = onDemand(() => import("./SaveAllBar").then((m) => m.SaveAllBar), null, { floating: true });
export const DeleteAllDialog = onDemand(() => import("./DeleteAllDialog").then((m) => m.DeleteAllDialog), null, { floating: true });

/** The screen an address opens, asked for right away: it arrives while the photos list is still on its way. */
export function preloadFor(route: string) {
  if (route.startsWith("/photo/")) EditorScreen.preload();
  else if (route.startsWith("/collage/")) CollageRoute.preload();
  else if (route.startsWith("/item/")) ItemScreen.preload();
  else if (route.startsWith("/split/") && splitReviewOn()) SplitRoute.preload();
}

/** All of it, the likeliest first. Not for sellers who asked their phone to save data. */
export function preloadAll() {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  for (const part of [EditorScreen, SaveAllBar, CollageRoute, ItemCards, ItemScreen, DeleteAllDialog]) part.preload();
}
