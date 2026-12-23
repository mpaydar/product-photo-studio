import { emptySale, PAYMENTS, type GarageSale } from "./page";

/** What the seller chose for one item. Title and description stay undefined until edited: the draft's are used. */
export interface ItemChoice {
  picked: boolean;
  title?: string;
  description?: string;
  price: string;
}

export interface GarageSaved {
  sale: GarageSale;
  items: Record<string, ItemChoice>;
}

const KEY = "studio.garageSale";

/**
 * Kept in this browser only. The exact address is never stored: it is typed again each visit, so it can't be left
 * behind on a shared computer, and the choice to show it starts at Hide every time.
 */
export function readSaved(): GarageSaved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<GarageSaved> | null;
    const sale = { ...emptySale(), ...(raw?.sale ?? {}), exactAddress: "", showExactAddress: false };
    sale.payments = Array.isArray(sale.payments) ? sale.payments.filter((p) => PAYMENTS.includes(p)) : [];
    return { sale, items: raw?.items && typeof raw.items === "object" ? raw.items : {} };
  } catch {
    return { sale: emptySale(), items: {} };
  }
}

export function writeSaved(saved: GarageSaved): void {
  const { exactAddress: _address, showExactAddress: _show, ...sale } = saved.sale;
  try {
    localStorage.setItem(KEY, JSON.stringify({ sale, items: saved.items }));
  } catch {
    // Storage full or off: the page can still be made and downloaded
  }
}
