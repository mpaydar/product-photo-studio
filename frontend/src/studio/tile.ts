/** What a photo's tile is called for screen readers: its name first, then its state, then the badge over its picture. */
export const tileLabel = (name: string, status: string, richer: boolean): string => [name, status, richer && "Deeper blacks"].filter(Boolean).join(", ");
