import { photoUrl } from "./server";

/** The server's copies of a photo for a tile: the browser takes the smallest that is sharp on its screen. */
export function photoSources(imageId: string, revision?: number | null): string {
  const at = (size: "thumb" | "medium" | "preview") => photoUrl(imageId, { revision, [size]: true });
  return `${at("thumb")} 320w, ${at("medium")} 640w, ${at("preview")} 1600w`;
}

/** The same for a collage's own copy of a photo. */
export const collageSources = (file: string) => `${file}?size=medium 640w, ${file}?size=preview 1600w`;

/**
 * How wide a tile on Home is: 2 columns on phones, 3 from 640 px, 5 from 1024 px, where the page stops growing.
 * `part`: how much of the tile the picture takes, for a photo in a collage.
 */
export function tileSizes(part = 1): string {
  const of = (columns: number) => (part === 1 ? `/ ${columns}` : `* ${+(part / columns).toFixed(3)}`);
  return `(min-width: 1024px) ${Math.round(182 * part)}px, (min-width: 640px) calc((100vw - 88px) ${of(3)}), calc((100vw - 44px) ${of(2)})`;
}

/** The longer side of a photo's frame, as a part of the square tile its collage is drawn in. */
export function framePart(frame: { width: number; height: number }, output: { width: number; height: number }): number {
  const longest = Math.max(output.width, output.height);
  return Math.max((frame.width * output.width) / longest, (frame.height * output.height) / longest);
}
