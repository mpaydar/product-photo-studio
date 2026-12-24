import { onBack, useConnection } from "../lib/connection";
import { setSave } from "../studio/saves";
import { create } from "zustand";
import { ApiError, request } from "../lib/http";
import { useEffect, useState } from "react";
import { emptyListing, type Listing, type ListingWarning, type Market } from "./listing";

/** After a failure, as for edits and collages; at once when a lost connection is back. */
const RETRY_MS = 10_000;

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
  /** The password gate refused an answer: all of them wait here until the seller has signed in again. */
  signedOut: boolean;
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

/** The answers but those just sent; one changed since then stays. */
const without = (unsent: ListingChanges, sent: ListingChanges) =>
  Object.fromEntries(Object.entries(unsent).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(sent[field as keyof ListingChanges]))) as ListingChanges;

export const useListings = create<ListingsState>((set, get) => {
  const save = () => write(STORE, get().entries);
  const put = (key: string, entry: Entry) => {
    set({ entries: { ...get().entries, [key]: entry } });
    save();
  };
  const sending = new Set<string>();
  let rulesAsked = false;
  const waiting = new Map<string, string>();
  /** After a failure: one more try each, however many answers were given meanwhile. */
  const retries = new Map<string, ReturnType<typeof setTimeout>>();
  // Back online: what is waiting goes
  const flushWaiting = () => {
    for (const [key, imageId] of waiting) void get().flush(key, imageId);
  };
  window.addEventListener("online", flushWaiting);
  onBack(flushWaiting);

  return {
    entries: read<Record<string, Entry>>(STORE, {}),
    signedOut: false,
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
      let failed = false;
      try {
        const { revision } = await patchListing(imageId, sent);
        const now = get().entries[key];
        if (now) {
          // Answers changed meanwhile stay waiting
          put(key, { ...now, unsent: without(now.unsent, sent), listing: { ...now.listing, revision } });
        }
        if (get().signedOut) set({ signedOut: false }); // Signed in again in another tab
        // Answered while this was on its way: that goes next, below
        if (Object.keys(get().entries[key]?.unsent ?? {}).length > 0) waiting.set(key, imageId);
        else waiting.delete(key);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          // Signed out: nothing is lost, and nothing can go before the page is reloaded
          failed = true;
          waiting.delete(key);
          set({ signedOut: true });
        } else if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          // Refused (422): kept here, never sent again in a loop. What was answered meanwhile goes next, below
          const now = get().entries[key];
          const unsent = without(now?.unsent ?? {}, sent);
          if (now) put(key, { ...now, unsent });
          if (Object.keys(unsent).length > 0) waiting.set(key, imageId);
          else waiting.delete(key);
        } else {
          failed = true;
          waiting.set(key, imageId); // Offline: sent when back
          // A server that answers with a fault isn't "gone", so nothing says it's back: another try after a pause
          clearTimeout(retries.get(key));
          retries.set(key, setTimeout(() => {
            if (waiting.has(key) && !useConnection.getState().down) void get().flush(key, waiting.get(key)!);
          }, RETRY_MS));
          setSave(`listing:${key}`, "unsaved");
        }
      } finally {
        sending.delete(key);
        if (!waiting.has(key)) setSave(`listing:${key}`, undefined);
      }
      if (!failed && waiting.has(key) && navigator.onLine !== false && Object.keys(get().entries[key]?.unsent ?? {}).length > 0) {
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
        put(key, { listing: apply(server, entry?.unsent ?? {}), unsent: entry?.unsent ?? {}, open: entry?.open ?? false });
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
