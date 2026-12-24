import { edit, newEditState, type Cover } from "../editor/editState";
import { ApiError } from "../lib/http";
import type { TextRead } from "../studio/textRead";
import { COVER_WAIT_MS, coverDeps, withSerialCovers, type CoverDeps } from "../studio/saveAllCovers";
import { mergeCovers, sameCovers } from "../studio/mergeCovers";
import { asLeft } from "./asLeft";
import { designOf } from "./build";
import type { PictureState } from "./pictureState";

/**
 * The serial number check of a new collage: what the editor covers on opening a photo is covered here too, for photos
 * never opened there. By layer, kept in the collage until it's done; a collage made before this has none.
 * wait: not read yet, nothing is saved. unchecked: it can't be read, the seller is told to look.
 */
export type SerialCheck = "wait" | "unchecked";

const withCheck = (p: PictureState, id: string, check?: SerialCheck): PictureState => {
  const { [id]: _was, ...rest } = designOf(p).serials ?? {};
  return { ...p, design: { ...designOf(p), serials: check ? { ...rest, [id]: check } : rest } };
};

/** These layers' photos are read again before anything is saved: a retaken photo is a new picture. */
export function readAgain(p: PictureState, ids: Iterable<string>): PictureState {
  let next = p;
  for (const id of ids) if (p.layers.some((l) => l.id === id) && designOf(next).serials?.[id] !== "wait") next = withCheck(next, id, "wait");
  return next;
}

/**
 * These layers couldn't take in what another device hid as well as their own (more than a layer holds): nothing is
 * saved until the seller looks at them, as for a photo that couldn't be read.
 */
export function cannotMeet(p: PictureState, ids: Iterable<string>): PictureState {
  let next = p;
  for (const id of ids) if (p.layers.some((l) => l.id === id)) next = withCheck(next, id, "unchecked");
  return next;
}

export function serialsOf(p: PictureState): { waiting: string[]; unchecked: string[] } {
  const serials = designOf(p).serials ?? {};
  const of = (check: SerialCheck) => p.layers.filter((l) => serials[l.id] === check).map((l) => l.id);
  return { waiting: of("wait"), unchecked: of("unchecked") };
}

/** The answer for one photo: what to cover, or null when it couldn't be checked. */
export function withFound(p: PictureState, id: string, found: Cover[] | null): PictureState {
  const layer = p.layers.find((l) => l.id === id);
  if (!layer || designOf(p).serials?.[id] !== "wait") return p;
  if (!found) return withCheck(p, id, "unchecked");
  const has = layer.edit.covers ?? [];
  // Under the seller's own, so taking back the last one takes theirs
  const covers = mergeCovers(found, has);
  if (!covers) return withCheck(p, id, "unchecked");
  const next = sameCovers(covers, has) ? p : { ...p, layers: p.layers.map((l) => (l.id === id ? { ...l, edit: edit(l.edit, { covers }) } : l)) };
  return withCheck(next, id);
}

/** Photos by name, as Save all names them: three at most. */
export function namesOf(names: string[]): string {
  const shown = names.slice(0, 3).map((n) => n.replace(/\.[^.\s]+$/, "") || "a photo").join(", ");
  return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown;
}

/** One photo's name at the start of a sentence, not longer than a line or so. */
export function nameFirst(name: string): string {
  const shown = namesOf([name]);
  if (shown === "a photo") return "A photo";
  return shown.length > 40 ? `${shown.slice(0, 39)}…` : shown;
}

type Asked = { key: string; imageId?: string; width?: number; height?: number; cutoutRevision?: number; stopped?: boolean };

/** What is hidden on the photo in the editor now, or undefined when that isn't known. */
async function hiddenThere({ imageId, ...photo }: Asked): Promise<Cover[] | undefined> {
  const left = imageId ? await asLeft({ ...photo, imageId }) : undefined;
  return typeof left === "object" ? left.covers : undefined;
}

/** Reads one photo for as long as it takes. null: it can't be checked; undefined: `gone`, nobody waits any more. */
export async function findSerials(
  photo: Asked, gone: () => boolean, deps: CoverDeps = coverDeps, there = hiddenThere,
): Promise<Cover[] | null | undefined> {
  const now = () => (gone() ? Infinity : deps.now());
  // "Not found" from a server that has the check means the photo is gone, so it can't be read: not the same as clear
  const known = (ask: (id: string) => Promise<TextRead>) => (id: string) => ask(id).catch((err: unknown) => {
    if (err instanceof ApiError && err.status === 404 && err.code) throw new Error(err.message);
    throw err;
  });
  while (!gone()) {
    const check = await withSerialCovers(photo, newEditState(), deps.now() + COVER_WAIT_MS, { ...deps, now, read: known(deps.read), ask: known(deps.ask) });
    // Too many parts to hide on one photo: as one that can't be checked, so the seller looks
    if (check.kind === "unchecked" || check.kind === "tooMany") return null;
    if (check.kind === "reading") continue;
    const found = check.state.covers ?? [];
    // The editor hid one itself, and it's left out above. Still hidden there: here too. Shown again there: it stays shown
    if (deps.applied(photo.key).size === 0) return found;
    const hidden = await there(photo);
    return (hidden && mergeCovers(found, hidden)) ?? null;
  }
  return undefined;
}
