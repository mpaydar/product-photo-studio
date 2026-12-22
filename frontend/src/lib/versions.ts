import type { ImageEntry } from "./types";

type Versioned = Pick<ImageEntry, "versions" | "version_revisions">;

/** The most recently saved version, optionally limited to some names. undefined means the original. */
export function latestVersion(img: Versioned, among?: string[]): string | undefined {
  const names = img.versions.filter((v) => !among || among.includes(v));
  const revision = (v: string) => img.version_revisions?.[v] ?? 0;
  return names.reduce<string | undefined>(
    (best, v) => (best === undefined || revision(v) >= revision(best) ? v : best),
    undefined,
  );
}

/** The latest version to retouch: the cutout, or an earlier touch-up. */
export function latestRetouchable(img: Versioned): string | undefined {
  return latestVersion(img, ["nobg", "inpainted"]);
}

/** The latest cutout including touch-ups, or undefined if the background was never removed. */
export function latestCutout(img: Versioned): string | undefined {
  return img.versions.includes("nobg") ? latestRetouchable(img) : undefined;
}
