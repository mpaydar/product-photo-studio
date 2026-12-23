import { useEffect, useState } from "react";
import { emptyDetails, type SaleDetails } from "./plan";
import { ARROWS, TAG_SIZES, type Arrow, type TagSize } from "./signs";

/** What the seller set up for printing. Kept only in this browser. */
export interface PrintSetup {
  details: SaleDetails;
  /** Typed prices, by item key. Never filled in by the app. */
  prices: Record<string, string>;
  /** The seller's order of item keys; items not listed follow in the photos' order. */
  order: string[];
  /** Items left out. */
  off: string[];
  featured: string[];
  perPage: number;
  /** Every item key the list has shown, so a photo that finishes later is known to be new. */
  seen: string[];
  /** The seller left an item out or moved one: items added after that come in unchecked. */
  edited: boolean;
  /** Price tags: the size, and whether each tag also says "or make an offer". */
  tags: { size: TagSize; offer: boolean };
  /** Yard sign: the seller's own headline (empty prints "GARAGE SALE") and the arrow. */
  sign: { headline: string; arrow: Arrow };
}

export const KEY = "studio.printSetup";
export const emptySetup = (): PrintSetup => ({ details: emptyDetails(), prices: {}, order: [], off: [], featured: [], perPage: 3, seen: [], edited: false,
  tags: { size: "2x1", offer: false }, sign: { headline: "", arrow: "right" } });

export function readSetup(storage: Pick<Storage, "getItem"> = localStorage): PrintSetup {
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? "null") as Partial<PrintSetup> | null;
    const base = emptySetup();
    if (!saved) return base;
    const setup = { ...base, ...saved, details: { ...base.details, ...saved.details }, tags: { ...base.tags, ...saved.tags }, sign: { ...base.sign, ...saved.sign } };
    if (!Object.hasOwn(TAG_SIZES, setup.tags.size)) setup.tags.size = base.tags.size;
    if (!ARROWS.some((a) => a.id === setup.sign.arrow)) setup.sign.arrow = base.sign.arrow;
    return setup;
  } catch {
    return emptySetup();
  }
}

/**
 * Takes in items that appeared since the list was last shown (photos that finished while the screen was
 * open): checked, unless the seller already edited the list, then unchecked. Nothing typed changes, and the
 * same setup comes back when nothing is new.
 */
export function admit(setup: PrintSetup, keys: string[]): PrintSetup {
  const seen = new Set(setup.seen);
  const fresh = keys.filter((k) => !seen.has(k));
  if (fresh.length === 0) return setup;
  return {
    ...setup,
    seen: [...setup.seen, ...fresh],
    off: setup.edited ? [...setup.off, ...fresh.filter((k) => !setup.off.includes(k))] : setup.off,
  };
}

export function useSetup(): [PrintSetup, (change: (s: PrintSetup) => PrintSetup) => void] {
  const [setup, set] = useState(() => readSetup());
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(setup));
    } catch {
      // Storage full or off: the page still works until it is closed
    }
  }, [setup]);
  return [setup, (change) => set(change)];
}
