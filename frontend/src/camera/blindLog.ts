/**
 * The blind rounds' log (?camblind=N, the user's real-phone test): for each photo, what the camera would have said.
 * Kept on the phone only (localStorage), never sent; ?camblindlog=1 shows it in the camera with "Copy these lines".
 * No picture data: the time, the photo's name, the checks that were off, Ready, and how fast the phone was turning.
 */
export interface BlindEntry {
  at: string;
  /** The blind round (1-9), or 0 for a photo taken with everything shown (?camlog=1). */
  round: number;
  name: string;
  /** The checks that were off at the shutter, worst first as the tips would have come. */
  tips: string[];
  ready: boolean;
  /** Turning at the shutter, degrees a second: the 300 ms mean and the last second's peak (none without a gyroscope). */
  mean?: number;
  peak?: number;
  /** Motion wasn't allowed or there's no sensor: a note, not a fault (it never stops Ready). */
  noMotion?: boolean;
  /** The tilt at the shutter, degrees (pitch below the horizon, roll of the horizon): any level limit can be judged again from it. */
  pitch?: number;
  roll?: number;
}

const KEY = "studio.camblind";
const KEEP = 300;

export function blindEntries(store: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): BlindEntry[] {
  try {
    const v = JSON.parse(store?.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function addBlind(e: BlindEntry, store: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage) {
  try {
    store?.setItem(KEY, JSON.stringify([...blindEntries(store), e].slice(-KEEP)));
  } catch {
    // a full or blocked store: the photo's name still says it
  }
}

/** One line a photo, tab-separated, with a header: to paste into an email or a sheet. */
export function blindLines(entries: BlindEntry[]): string[] {
  const rows = entries.map((e) => [e.at, e.round ? `r${e.round}` : "shown", e.name, e.ready ? "ready" : "not ready", e.tips.join(",") || "-", e.mean ?? "-", e.peak ?? "-", e.pitch ?? "-", e.roll ?? "-", e.noMotion ? "no motion" : "-"].join("\t"));
  return [`camera log: ${entries.length} photos`, ["time", "round", "photo", "ready", "off at the shutter", "turn mean °/s", "turn peak °/s", "pitch °", "roll °", "note"].join("\t"), ...rows];
}
