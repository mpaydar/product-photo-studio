import { useEffect, useState } from "react";
import type { Item } from "./shots";

/** The seller's items, or undefined when the server has no Items (STUDIO_ITEMS off, or an older server). */
export function useItems(): Item[] | undefined {
  const [items, setItems] = useState<Item[]>();
  useEffect(() => {
    let current = true;
    const load = () =>
      fetch("/api/items")
        .then((r) => (r.ok ? r.json() : undefined))
        .then((data: { items?: Item[] } | undefined) => current && setItems(data?.items), () => undefined);
    void load();
    const again = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", again);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", again);
    };
  }, []);
  return items;
}

/** The item a photo belongs to. */
export const itemOf = (items: Item[] | undefined, imageId: string | undefined) =>
  imageId ? items?.find((i) => i.photo_ids.includes(imageId)) : undefined;
