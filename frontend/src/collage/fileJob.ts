import { readPictureState, type PictureState } from "./pictureState";
import type { CollagePictures } from "./render";

export interface FileJob {
  serverId: string;
  /** The collage it is made from (pictureMark). After a change, like a part hidden since, it isn't the collage's file. */
  of?: string;
  file: ServerFile;
}

export interface ServerFile {
  id: string;
  status: "waiting" | "working" | "done" | "failed";
  download_url: string;
  safe: boolean;
}

/** A file the computer is making, kept so it carries on after the seller leaves the page. */
export const JOB = (key: string) => `studio.collageFile.${key}`;

/**
 * Short, and different after any change to the photos, their edits and places, the look or the words. The same after a
 * reload: labels are measured again there, so their boxes don't count.
 */
export function pictureMark(picture: PictureState): string {
  const { design: _design, ...drawn } = readPictureState(JSON.parse(JSON.stringify(picture)));
  const layers = drawn.layers.map(({ label, ...l }) => ({ ...l, label: label && [label.text, label.corner] }));
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const ch of JSON.stringify({ ...drawn, layers })) {
    const n = ch.codePointAt(0)!;
    a = Math.imul(a ^ n, 2654435761);
    b = Math.imul(b ^ n, 1597334677);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** The file kept for a collage, whatever it was made from. */
export function keptJob(key: string): FileJob | undefined {
  try {
    const job = JSON.parse(localStorage.getItem(JOB(key)) ?? "null") as FileJob | null;
    return job?.serverId && job.file?.id ? job : undefined;
  } catch {
    return undefined;
  }
}

/** Whether it was made from the collage as it is now: an older one could show what was hidden since. */
export const isCurrent = (job: FileJob | undefined, picture: PictureState | undefined): job is FileJob =>
  !!job?.of && !!picture && job.of === pictureMark(picture);

/**
 * Whether the server holds this very picture, so a file made there is of it. A save it refused leaves an older copy
 * there, which could show what was hidden since.
 */
export const isHeld = (saved: { picture?: PictureState; unsent?: boolean; serverProblem?: string } | undefined, of: string): boolean =>
  !!saved?.picture && !saved.unsent && !saved.serverProblem && pictureMark(saved.picture) === of;

/** True while a photo with a hidden part isn't there, so its part can't be applied either. */
export const notShown = (picture: PictureState, pictures: CollagePictures): boolean =>
  picture.layers.some((l) => !!l.edit.covers?.length && !pictures.layers[l.id]);

export const NOT_HIDDEN = "Not saved: a hidden part couldn't be applied. Wait for the photo to load, then save again.";
