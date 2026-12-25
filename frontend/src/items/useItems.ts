import { useEffect, useState } from "react";
import { onBack } from "../lib/connection";
import type { Item } from "./shots";

type Get = (url: string) => Promise<Pick<Response, "ok" | "json">>;

/** Whether this server has Items: /api/rules' features.items. Missing (an older server) or unreadable means no. */
export const itemsOn = (get: Get): Promise<boolean> =>
  get("/api/rules")
    .then((r) => (r.ok ? r.json() : undefined))
    .then((rules: { features?: { items?: unknown } } | undefined) => rules?.features?.items === true, () => false);

/**
 * The seller's items, or undefined when the server has no Items. /api/items is asked only when the server says
 * Items is on, so with it off a Home load logs no 404 in the console.
 */
export const fetchItems = (get: Get, on: Promise<boolean>): Promise<Item[] | undefined> =>
  on.then((yes) => (yes ? get("/api/items").then((r) => (r.ok ? r.json() : undefined)) : undefined))
    .then((data: { items?: Item[] } | undefined) => data?.items, () => undefined);

const RELOAD = "studio-items-changed";
/** After this page changed items (a move into a folder): every useItems reads them again. */
export const reloadItems = () => window.dispatchEvent(new Event(RELOAD));

// Asked once a page: the flag is the server's, and only changes with a restart
let onOnce: Promise<boolean> | undefined;

/** Whether Items is on, asked once a page; again after a time the server couldn't be asked. */
export const itemsOnOnce = () => (onOnce ??= itemsOn(async (url) => {
  try {
    const answer = await fetch(url);
    if (!answer.ok) onOnce = undefined;
    return answer;
  } catch (err) {
    onOnce = undefined;
    throw err;
  }
}));

/** The seller's items, or undefined when the server has no Items (STUDIO_ITEMS off, or an older server). */
export function useItems(): Item[] | undefined {
  const [items, setItems] = useState<Item[]>();
  useEffect(() => {
    let current = true;
    const load = () => fetchItems(fetch, itemsOnOnce()).then((found) => current && setItems(found));
    void load();
    const again = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", again);
    window.addEventListener(RELOAD, load);
    const offBack = onBack(() => void load());
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener(RELOAD, load);
      offBack();
    };
  }, []);
  return items;
}

/** The item a photo belongs to. */
export const itemOf = (items: Item[] | undefined, imageId: string | undefined) =>
  imageId ? items?.find((i) => i.photo_ids.includes(imageId)) : undefined;
