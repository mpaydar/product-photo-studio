/** The photo before or after this one, in the order the start screen shows them. No wrapping round. */
export function neighbour<T extends { key: string }>(photos: T[], key: string, step: -1 | 1): T | undefined {
  const at = photos.findIndex((p) => p.key === key);
  return at < 0 ? undefined : photos[at + step];
}

/** "3 of 12", or nothing when there is only one photo. */
export function placeLine(photos: { key: string }[], key: string): string | undefined {
  const at = photos.findIndex((p) => p.key === key);
  return at < 0 || photos.length < 2 ? undefined : `${at + 1} of ${photos.length}`;
}
