import { onBack } from "../lib/connection";
import { setSave } from "../studio/saves";
import { create } from "zustand";
import { ApiError, request } from "../lib/http";
import { useEffect, useState } from "react";
import { emptyListing, type Listing, type ListingWarning, type Market } from "./listing";
import { answered } from "./typed";

/** What a PATCH may send: any answer, and per-marketplace title and description edits. */
export type ListingChanges = Partial<Omit<Listing, "revision" | "title" | "description" | "warnings">> & {
  title?: Partial<Record<Market, string | null>>;
  description?: Partial<Record<Market, string | null>>;
};

export async function getListing(imageId: string): Promise<Listing> {
  return { ...emptyListing(), ...((await (await request(`/api/images/${imageId}/listing`)).json()) as Partial<Listing>) };
}

/** Serials and IMEIs in text the app shows or copies (POST .../listing/check). Nothing is stored; a failure finds nothing. */
export async function checkListingText(imageId: string, text: string): Promise<ListingWarning[]> {
  if (!text.trim()) return [];
  try {
    const res = await request(`/api/images/${imageId}/listing/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const { warnings } = (await res.json()) as { warnings?: ListingWarning[] };
    return Array.isArray(warnings) ? warnings : [];
  } catch {
    return []; // An older server, or offline: no warning rather than a wrong one
  }
}

/** The warnings for `text`, looked at again 600 ms after it stops changing. */
export function useTextWarnings(imageId: string | undefined, text: string): ListingWarning[] {
  const [found, setFound] = useState<{ text: string; warnings: ListingWarning[] }>();
  useEffect(() => {
    if (!imageId) return;
    let live = true;
    const timer = setTimeout(() => void checkListingText(imageId, text).then((warnings) => live && setFound({ text, warnings })), 600);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [imageId, text]);
  // Positions belong to the text they were found in: none while the text has changed since
  return found?.text === text ? found.warnings : [];
}

export async function patchListing(imageId: string, changes: ListingChanges): Promise<{ revision: number; listing: Listing }> {
  const res = await request(`/api/images/${imageId}/listing`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  return res.json();
}

interface Entry {
  listing: Listing;
  /** Answers not yet on the server: before the upload ends, or while offline. */
  unsent: ListingChanges;
  /** The cards are being shown for this photo (until done or Not now). */
  open: boolean;
}

const STORE = "studio.listings";
const ASK = "studio.askWhileProcessing";
const NOT_NOW = "studio.notNowInARow";

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or off: answers still go to the server
  }
}

/** Title and description merge per marketplace, as on the server. */
function merge(into: ListingChanges, changes: ListingChanges): ListingChanges {
  const out: ListingChanges = { ...into, ...changes };
  if (changes.title) out.title = { ...into.title, ...changes.title };
  if (changes.description) out.description = { ...into.description, ...changes.description };
  return out;
}
const apply = (l: Listing, changes: ListingChanges): Listing => merge(l as ListingChanges, changes) as Listing;

interface ListingsState {
  entries: Record<string, Entry>;
  /** How long the server keeps a photo after its last use, from /api/rules; unknown on older servers. */
  retentionHours?: number;
  /** Reads the server's rules once. */
  readRules: () => void;
  /** The photo whose cards ask, once, whether to stop asking: after Not now 3 times in a row. */
  askStopFor?: string;
  /** False once the seller chose "Stop asking". */
  asking: boolean;
  /** Opens the cards for a photo just added, unless the seller stopped them. */
  start: (key: string) => void;
  /** Saves answers here at once, and sends them when the photo is on the server. */
  answer: (key: string, imageId: string | undefined, changes: ListingChanges) => void;
  /** Sends what is waiting, such as answers given while uploading. */
  flush: (key: string, imageId: string) => Promise<void>;
  /** Reads the server's draft, for a photo opened on another device or after storage was cleared. */
  load: (key: string, imageId: string) => Promise<void>;
  /** Closes the cards: finished, or Not now. Returns true when it's time to ask once about stopping. */
  close: (key: string, imageId: string | undefined, notNow: boolean) => boolean;
  /** The seller's answer to "Stop asking?"; also the switch in the draft. */
  setAsking: (on: boolean) => void;
  /** Shows the cards again, on the seller's request, for any photo. */
  reopen: (key: string) => void;
  forget: (key: string) => void;
}

export const useListings = create<ListingsState>((set, get) => {
  const save = () => write(STORE, get().entries);
  const put = (key: string, entry: Entry) => {
    set({ entries: { ...get().entries, [key]: entry } });
    save();
  };
  const sending = new Set<string>();
  let rulesAsked = false;
  const waiting = new Map<string, string>();
  // Back online: what is waiting goes
  const flushWaiting = () => {
    for (const [key, imageId] of waiting) void get().flush(key, imageId);
  };
  window.addEventListener("online", flushWaiting);
  onBack(flushWaiting);

  return {
    entries: read<Record<string, Entry>>(STORE, {}),
    asking: read<boolean>(ASK, true),

    readRules: () => {
      if (rulesAsked) return;
      rulesAsked = true;
      request("/api/rules").then((res) => res.json()).then((rules: { retention_hours?: unknown }) => {
        if (typeof rules.retention_hours === "number" && rules.retention_hours > 0) set({ retentionHours: rules.retention_hours });
      }, () => { rulesAsked = false; });
    },

    start: (key) => {
      if (!get().asking || get().entries[key]) return;
      put(key, { listing: emptyListing(), unsent: {}, open: true });
    },

    answer: (key, imageId, changes) => {
      answered(key, changes); // Words typed on a card and not confirmed never come back over a newer answer
      const entry = get().entries[key] ?? { listing: emptyListing(), unsent: {}, open: false };
      put(key, { ...entry, listing: apply(entry.listing, changes), unsent: merge(entry.unsent, changes) });
      if (imageId) void get().flush(key, imageId);
    },

    flush: async (key, imageId) => {
      const entry = get().entries[key];
      if (!entry || Object.keys(entry.unsent).length === 0) return;
      if (sending.has(key)) {
        // One request at a time; the next goes when this one ends
        waiting.set(key, imageId);
        return;
      }
      sending.add(key);
      if (!waiting.has(key)) setSave(`listing:${key}`, "saving");
      const sent = entry.unsent;
      try {
        const { revision } = await patchListing(imageId, sent);
        const now = get().entries[key];
        if (now) {
          // Answers changed meanwhile stay waiting
          const unsent = Object.fromEntries(Object.entries(now.unsent).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(sent[field as keyof ListingChanges]))) as ListingChanges;
          put(key, { ...now, unsent, listing: { ...now.listing, revision } });
        }
        waiting.delete(key);
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          // Refused (422): kept here, never sent again in a loop
          const now = get().entries[key];
          if (now) put(key, { ...now, unsent: {} });
          waiting.delete(key);
        } else {
          waiting.set(key, imageId); // Offline: sent when back
          setSave(`listing:${key}`, "unsaved");
        }
      } finally {
        sending.delete(key);
        if (!waiting.has(key)) setSave(`listing:${key}`, undefined);
      }
      if (waiting.has(key) && navigator.onLine !== false && Object.keys(get().entries[key]?.unsent ?? {}).length > 0) {
        const id = waiting.get(key)!;
        waiting.delete(key);
        void get().flush(key, id);
      }
    },

    load: async (key, imageId) => {
      if (get().entries[key]?.listing.revision) return;
      try {
        const server = await getListing(imageId);
        const entry = get().entries[key];
        // Answers given here and not yet sent win over the server's copy
        const listing = apply(server, entry?.unsent ?? {});
        // Answered in another tab or on another device: newer than words waiting on a card here. An answer that is
        // the same as before is no news: the seller may be changing it right now
        const before = entry?.listing ?? emptyListing();
        answered(key, Object.fromEntries(Object.entries(listing).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field as keyof Listing]))) as ListingChanges);
        put(key, { listing, unsent: entry?.unsent ?? {}, open: entry?.open ?? false });
      } catch {
        // An older server, or offline: the local copy stays
      }
    },

    close: (key, imageId, notNow) => {
      const entry = get().entries[key];
      if (!entry) return false;
      put(key, { ...entry, open: false });
      if (notNow) get().answer(key, imageId, { cards_dismissed: true });
      const inARow = notNow ? read<number>(NOT_NOW, 0) + 1 : 0;
      write(NOT_NOW, inARow);
      const ask = notNow && inARow === 3;
      if (ask) set({ askStopFor: key });
      return ask;
    },

    setAsking: (on) => {
      write(ASK, on);
      write(NOT_NOW, 0);
      set({ asking: on, askStopFor: undefined });
    },

    reopen: (key) => {
      const entry = get().entries[key] ?? { listing: emptyListing(), unsent: {}, open: false };
      put(key, { ...entry, open: true });
    },

    forget: (key) => {
      const { [key]: _gone, ...rest } = get().entries;
      set({ entries: rest });
      save();
    },
  };
});
