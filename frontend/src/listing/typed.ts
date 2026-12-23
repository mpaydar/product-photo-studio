import { useState } from "react";
import type { ListingChanges } from "./listings";

/** The question cards' own words: what a seller types before Use or Next. */
type Field = "category_other" | "brand" | "model" | "issue_note";

/**
 * Words typed but not confirmed, kept while this page is open: opening a tool closes the questions, and
 * "Finish the listing" brings the words back. They are never an answer until the seller says so.
 */
const typed = new Map<string, string>();
const at = (photoKey: string, field: Field) => `${photoKey}/${field}`;

/** A text field on a card: the words left there, else the saved answer. `left`: there were words. */
export function useTyped(photoKey: string, field: Field, saved: string) {
  const [left] = useState(() => typed.has(at(photoKey, field)));
  const [value, setValue] = useState(() => typed.get(at(photoKey, field)) ?? saved);
  const set = (next: string) => {
    typed.set(at(photoKey, field), next);
    setValue(next);
  };
  return [value, set, left] as const;
}

/** An answer to a field replaces the words waiting for it. */
export function answered(photoKey: string, changes: ListingChanges) {
  for (const field of Object.keys(changes)) typed.delete(at(photoKey, field as Field));
}
