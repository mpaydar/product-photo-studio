import { useEffect, useState } from "react";
import { emptyDetails, type SaleDetails } from "./plan";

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
}

export const KEY = "studio.printSetup";
export const emptySetup = (): PrintSetup => ({ details: emptyDetails(), prices: {}, order: [], off: [], featured: [], perPage: 3 });

export function readSetup(storage: Pick<Storage, "getItem"> = localStorage): PrintSetup {
  try {
    const saved = JSON.parse(storage.getItem(KEY) ?? "null") as Partial<PrintSetup> | null;
    const base = emptySetup();
    return saved ? { ...base, ...saved, details: { ...base.details, ...saved.details } } : base;
  } catch {
    return emptySetup();
  }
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
