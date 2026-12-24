import { useState, useSyncExternalStore } from "react";
import { categoryOfGuess, type CardId, type Category, type Listing } from "./listing";
import type { ListingChanges } from "./listings";

/** The question cards' own words: what a seller types before Use or Next. */
type Field = "category_other" | "brand" | "model" | "issue_note";

/**
 * Words typed but not confirmed, kept while this page is open: opening a tool closes the questions, and
 * "Finish the listing" brings the words back. They are never an answer until the seller says so.
 */
const typed = new Map<string, string>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((tell) => tell());
export const watchWords = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};
const at = (photoKey: string, field: Field) => `${photoKey}/${field}`;

export const waitingWords = (photoKey: string, field: Field) => typed.get(at(photoKey, field));
export const keepWords = (photoKey: string, field: Field, words: string) => {
  typed.set(at(photoKey, field), words);
  changed();
};

const CARD_OF: Record<Field, CardId> = { category_other: "what", brand: "brand", model: "brand", issue_note: "tested" };
const FIELDS = Object.keys(CARD_OF) as Field[];
/** The card with words still waiting: the questions come back there, also when its first part is answered. */
export const cardWithWords = (photoKey: string): CardId | undefined => {
  const field = FIELDS.find((f) => waitingWords(photoKey, f)?.trim());
  return field && CARD_OF[field];
};
/** The guess to ask about ("Is this a laptop?"), or null: what the seller chose, or began to type, wins over it. */
export const guessToAsk = (photoKey: string, guess: string | null | undefined, listing: Listing | undefined): Category | null =>
  listing?.category || waitingWords(photoKey, "category_other")?.trim() ? null : categoryOfGuess(guess);
/** The seller went on from this card, with Next or Skip. */
export const leftCard = (photoKey: string, card: CardId) => {
  FIELDS.forEach((f) => CARD_OF[f] === card && typed.delete(at(photoKey, f)));
  changed();
};

/**
 * A text field on a card: the words left there, else the saved answer. Never a copy of them: a newer answer from
 * another tab lets the words go while the card is open, and then shows. `left`: there were words when it opened.
 */
export function useTyped(photoKey: string, field: Field, saved: string) {
  const [left] = useState(() => waitingWords(photoKey, field) !== undefined);
  const words = useSyncExternalStore(watchWords, () => waitingWords(photoKey, field));
  return [words ?? saved, (next: string) => keepWords(photoKey, field, next), left] as const;
}

/** An answer to a field replaces the words waiting for it. */
export function answered(photoKey: string, changes: ListingChanges) {
  for (const field of Object.keys(changes)) typed.delete(at(photoKey, field as Field));
  changed();
}
