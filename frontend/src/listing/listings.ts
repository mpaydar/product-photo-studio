import { onBack, useConnection } from "../lib/connection";
import { setSave } from "../studio/saves";
import { create } from "zustand";
import { ApiError, request } from "../lib/http";
import { useEffect, useState } from "react";
import { categoryName, CONDITIONS, emptyListing, TESTED, type Category, type Listing, type ListingWarning, type Market } from "./listing";

/** After a failure, as for edits and collages; at once when a lost connection is back. */
const RETRY_MS = 10_000;

/** What a PATCH may send: any answer, and per-marketplace title and description edits. */
export type ListingChanges = Partial<Omit<Listing, "revision" | "title" | "description" | "warnings">> & {
  title?: Partial<Record<Market, string | null>>;
  description?: Partial<Record<Market, string | null>>;
};

/**
 * Where a listing lives on the server. A photo in an item shares the item's one listing (key "item:<id>"), so
 * every photo of it reads and answers the same draft; a photo with no item known yet uses its own key.
 */
export const ITEM_KEY = "item:";
const itemOfKey = (key: string) => (key.startsWith(ITEM_KEY) ? key.slice(ITEM_KEY.length) : undefined);
const listingUrl = (key: string, imageId: string) => {
  const item = itemOfKey(key);
  return item ? `/api/items/${encodeURIComponent(item)}/listing` : `/api/images/${imageId}/listing`;
};

export async function getListing(imageId: string, key = ""): Promise<Listing> {
  return { ...emptyListing(), ...((await (await request(listingUrl(key, imageId))).json()) as Partial<Listing>) };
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

export async function patchListing(imageId: string, changes: ListingChanges, key = ""): Promise<{ revision: number; listing: Listing }> {
  const res = await request(listingUrl(key, imageId), {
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
  /** A photo's answers from before its item was known (that photo's key), not yet checked against the item's own: not sent until then. */
  early?: string;
}

const STORE = "studio.listings";
/** Which item each photo's listing belongs to (photo key → item id), once the app knows it. */
const ITEMS = "studio.listingItems";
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

/** One of a photo's early answers that wasn't used. */
export interface Kept { field: string; value: unknown; now: unknown }
/** The fields a seller answers (not card bookkeeping or the guess). */
const ANSWERS = new Set(["category", "category_other", "brand", "model", "condition", "tested", "issue_note", "included", "title", "description"]);

const blank = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/**
 * A photo's early answers (given before its item was known) against the item's listing: only what the item
 * doesn't have yet is used (`fill`); an answer the item already has differently isn't (`kept`, said to the
 * seller). Per marketplace for title and description. The item's answers may come from another photo or device.
 */
export function fillMissing(item: Listing, unsentOfItem: ListingChanges, early: ListingChanges): { fill: ListingChanges; kept: Kept[]; otherKind?: unknown } {
  const fill: Record<string, unknown> = {};
  const kept: Kept[] = [];
  const has = { ...(item as unknown as Record<string, unknown>), ...(unsentOfItem as Record<string, unknown>) };
  // Another kind of thing than the item says (Phone on a Laptop): none of that photo's answers fit it
  if (!blank(early.category) && !blank(has.category) && early.category !== has.category) {
    const answers = Object.entries(early).filter(([field]) => ANSWERS.has(field)).map(([field, value]) => ({ field, value, now: has[field] }));
    return { fill: {}, kept: answers, otherKind: has.category };
  }
  for (const [field, value] of Object.entries(early)) {
    if (field === "title" || field === "description") {
      const now = { ...(item[field] ?? {}), ...((unsentOfItem as ListingChanges)[field] ?? {}) } as Record<string, unknown>;
      const part = Object.fromEntries(Object.entries(value ?? {}).filter(([market]) => blank(now[market])));
      if (Object.keys(part).length) fill[field] = part;
      continue;
    }
    // Card bookkeeping isn't an answer: done cards add up, a dismissal stays the item's
    if (field === "cards_done") {
      const now = (has.cards_done as string[] | undefined) ?? [];
      const more = (value as string[]).filter((c) => !now.includes(c));
      if (more.length) fill.cards_done = [...now, ...more];
      continue;
    }
    if (field === "cards_dismissed") continue;
    const now = has[field];
    if (blank(now) || (typeof now === "boolean" && now === false && field !== "guess_confirmed")) fill[field] = value;
    else if (JSON.stringify(now) !== JSON.stringify(value)) kept.push({ field, value, now });
  }
  return { fill: fill as ListingChanges, kept };
}

interface ListingsState {
  /** By listing key: "item:<id>" for a photo in an item, else the photo's key. Read with entryFor. */
  entries: Record<string, Entry>;
  /** Photo key → its item's id. */
  items: Record<string, string>;
  /** An answer given on this photo before its item was known that the item already had differently: not used. */
  keptBack?: KeptBack;
  /** The seller read it. */
  endKeptBack: () => void;
  /**
   * The photo is in this item now (undefined: none known). Its answers become the item's, shared with the item's
   * other photos. Moved to another item: what it answered stays the old item's, and anything not yet sent goes
   * to the old item (its own address), never to the new one.
   */
  inItem: (key: string, itemId: string | undefined) => void;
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
  // Every method takes a photo key (or a listing key) and works on its listing's entry
  const at = (key: string) => listingKey(get(), key);
  const putAt = (key: string, entry: Entry) => {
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

    items: read<Record<string, string>>(ITEMS, {}),

    inItem: (photoKey, itemId) => {
      const was = get().items[photoKey];
      if (was === itemId) return;
      const items = { ...get().items };
      if (itemId) items[photoKey] = itemId;
      else delete items[photoKey];
      const entries = { ...get().entries };
      const mine = entries[photoKey];
      if (itemId) {
        const key = ITEM_KEY + itemId;
        const shared = entries[key];
        // Its own entry, from before the item was known, is the item's (the server keeps one per item).
        // Another photo or device got there first: its answers stand. This photo's early answers fill only what
        // the item doesn't have; one it has differently isn't sent, and the seller is told (never lost silently,
        // never laid over the item's). This photo's cards don't ask again.
        if (mine && !was) {
          const answered = !!shared && (shared.listing.revision > 0 || Object.keys(shared.unsent).length > 0 || shared.listing.cards_dismissed);
          if (shared) {
            const { fill, kept, otherKind } = fillMissing(shared.listing, shared.unsent, mine.unsent);
            entries[key] = { listing: apply(shared.listing, fill), unsent: merge(shared.unsent, fill), open: shared.open || (mine.open && !answered) };
            if (kept.length) set({ keptBack: { key: photoKey, kept, otherKind } });
          } else entries[key] = { ...mine, early: Object.keys(mine.unsent).length > 0 ? photoKey : undefined };
          delete entries[photoKey];
        }
      }
      set({ items, entries });
      write(ITEMS, items);
      save();
      // Moved: answers the old item still waits for go to it, at its own address
      if (was && Object.keys(entries[ITEM_KEY + was]?.unsent ?? {}).length > 0) void get().flush(ITEM_KEY + was, "");
    },

    endKeptBack: () => set({ keptBack: undefined }),

    start: (key) => {
      if (!get().asking || get().entries[at(key)]) return;
      putAt(at(key), { listing: emptyListing(), unsent: {}, open: true });
    },

    answer: (photoKey, imageId, changes) => {
      const key = at(photoKey);
      const entry = get().entries[key] ?? { listing: emptyListing(), unsent: {}, open: false };
      putAt(key, { ...entry, listing: apply(entry.listing, changes), unsent: merge(entry.unsent, changes) });
      if (imageId || itemOfKey(key)) void get().flush(key, imageId ?? "");
    },

    flush: async (photoKey, imageId) => {
      const key = at(photoKey);
      const put = putAt;
      // Early answers are checked against the item's listing first, so they never lay over its answers
      if (get().entries[key]?.early && itemOfKey(key)) {
        await get().load(key, imageId);
        // Couldn't read it (offline): they wait, and go when the item's listing can be read
        if (get().entries[key]?.early) return void waiting.set(key, imageId);
      }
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
        const { revision } = await patchListing(imageId, sent, key);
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

    load: async (photoKey, imageId) => {
      const key = at(photoKey);
      // An item's listing is read on every open: another of its photos may have answered meanwhile
      if (!itemOfKey(key) && get().entries[key]?.listing.revision) return;
      try {
        const server = await getListing(imageId, key);
        const entry = get().entries[key];
        if (entry?.early) {
          // A photo's early answers: only what the item doesn't have yet
          const { fill, kept, otherKind } = fillMissing(server, {}, entry.unsent);
          putAt(key, { listing: apply(server, fill), unsent: fill, open: entry.open && !(server.revision > 0) });
          if (kept.length) set({ keptBack: { key: entry.early, kept, otherKind } });
          return;
        }
        // Answers given here and not yet sent win over the server's copy
        putAt(key, { listing: apply(server, entry?.unsent ?? {}), unsent: entry?.unsent ?? {}, open: entry?.open ?? false });
      } catch {
        // An older server, or offline: the local copy stays
      }
    },

    close: (photoKey, imageId, notNow) => {
      const key = at(photoKey);
      const entry = get().entries[key];
      if (!entry) return false;
      putAt(key, { ...entry, open: false });
      if (notNow) get().answer(photoKey, imageId, { cards_dismissed: true });
      const inARow = notNow ? read<number>(NOT_NOW, 0) + 1 : 0;
      write(NOT_NOW, inARow);
      const ask = notNow && inARow === 3;
      if (ask) set({ askStopFor: photoKey });
      return ask;
    },

    setAsking: (on) => {
      write(ASK, on);
      write(NOT_NOW, 0);
      set({ asking: on, askStopFor: undefined });
    },

    reopen: (photoKey) => {
      const key = at(photoKey);
      const entry = get().entries[key] ?? { listing: emptyListing(), unsent: {}, open: false };
      putAt(key, { ...entry, open: true });
    },

    // A photo deleted: its own entry goes; an item's stays for the item's other photos
    forget: (photoKey) => {
      if (get().items[photoKey]) {
        const { [photoKey]: _item, ...items } = get().items;
        set({ items });
        write(ITEMS, items);
        return;
      }
      const { [photoKey]: _gone, ...rest } = get().entries;
      set({ entries: rest });
      save();
    },
  };
});

/** The listing key for a photo key: its item's when known. A listing key given is returned as it is. */
export const listingKey = (state: Pick<ListingsState, "items">, key: string) =>
  key.startsWith(ITEM_KEY) ? key : state.items[key] ? ITEM_KEY + state.items[key] : key;

/** A photo's listing entry, wherever it's kept. Use in selectors: useListings((s) => entryFor(s, photo.key)). */
export const entryFor = (state: Pick<ListingsState, "items" | "entries">, photoKey: string) => state.entries[listingKey(state, photoKey)];

/** What wasn't used, for the photo whose early answers it was. otherKind: the item's category, when the photo's differed. */
export interface KeptBack { key: string; kept: Kept[]; otherKind?: unknown }

/** An answer as the app shows it to the seller: "Used, good", "Not tested", "Laptop", "Charger, box". */
export function answerWords(field: string, value: unknown): string {
  if (field === "category" && typeof value === "string") return value === "other" ? "Other" : categoryName(value as Category) ?? value;
  if (field === "condition") return CONDITIONS.find((c) => c.value === value)?.label ?? String(value);
  if (field === "tested") return TESTED.find((t) => t.value === value)?.label ?? String(value);
  if (Array.isArray(value)) return value.join(", ");
  if (value && typeof value === "object") return Object.values(value).filter(Boolean).join(" / ");
  return String(value);
}

/**
 * Another kind: "This item already says Laptop, so your answers on this photo weren't used."
 * Otherwise each answer not used, by name up to two: "This item already has its own answers, so “Used, good” and
 * “Samsung” from this photo weren't used." More than two: "…so some of your answers from this photo weren't used."
 */
export function keptBackLine(back: Pick<KeptBack, "kept" | "otherKind">): string {
  if (back.otherKind !== undefined) return `This item already says ${answerWords("category", back.otherKind)}, so your answers on this photo weren't used.`;
  const named = back.kept.map((k) => `\u201c${answerWords(k.field, k.value)}\u201d`);
  if (named.length > 2) return "This item already has its own answers, so some of your answers from this photo weren't used.";
  return `This item already has its own answers, so ${named.join(" and ")} from this photo ${named.length === 1 ? "wasn't" : "weren't"} used.`;
}
