import type { Cover, EditState } from "../editor/editState";
import { edit, MAX_COVERS } from "../editor/editState";
import { postJson, request } from "../lib/http";

/** What the server read on a photo (backend/ocr, docs/text-api.md). Covered text itself never comes back. */
export interface TextRead {
  status: "none" | "queued" | "running" | "done" | "failed" | "unavailable";
  cover?: CoverFound[];
  /** Every read, the idle one too: readable lines (conf 0.5 or more), and whether a name, contact or address was covered. */
  summary?: { lines: number; personal: boolean } | null;
  /** Text found but not readable (a blurry or angled label), at least 2 lines a region. */
  unread?: { box: Box4; lines: number }[];
  /** Every line on a screen, only after asking with { screen: true }. Boxes already padded by half a line. */
  screen?: { box: Box4; conf: number; line_height: number }[];
  error?: string | null;
  /** While queued or running: seconds left from the moment of this answer (the server's own measure). */
  estimate_seconds?: number;
  started_at?: string | null;
}

type Box4 = [number, number, number, number];

export interface CoverFound {
  id: string;
  kind: "serial" | "imei" | "name" | "address" | "contact" | "barcode" | "serial-like";
  conf: "high" | "medium";
  /** Covered by default. False: only offered. */
  apply: boolean;
  /** In the photo's own pixels, upright. */
  box: Box4;
  line_height: number | null;
}

const url = (imageId: string) => `/api/images/${encodeURIComponent(imageId)}/text`;

export async function readText(imageId: string): Promise<TextRead> {
  return (await (await request(url(imageId))).json()) as TextRead;
}

/** Ask for a read now, first in line; with screen, every line on a screen too. */
export async function askText(imageId: string, screen = false): Promise<TextRead> {
  return (await (await postJson(url(imageId), screen ? { screen: true } : {})).json()) as TextRead;
}

/** Stop a read the seller asked for: out of the queue, or stopped. Answers the read as it is then ("none"). */
export async function cancelText(imageId: string): Promise<TextRead> {
  return (await (await request(url(imageId), { method: "DELETE" })).json()) as TextRead;
}

/**
 * How long a read has left, as the app says it: "about 30 s", "about a minute", "about 3 min". Rounded up to 5 s
 * so it doesn't flicker; past the estimate, honest that it's longer (photos being cut out go first).
 */
export function waitText(left: number): string {
  if (!(left > 0)) return "taking a little longer";
  if (left < 55) return `about ${Math.max(5, Math.ceil(left / 5) * 5)} s`;
  const minutes = Math.round(left / 60);
  return minutes <= 1 ? "about a minute" : `about ${minutes} min`;
}

export const reading = (t: TextRead | undefined) => t?.status === "queued" || t?.status === "running";

/** A box in photo pixels as a mosaic cover: fractions of the photo before turning, the same space. */
function mosaic([x0, y0, x1, y1]: Box4, lineHeight: number | null, photo: { width: number; height: number }, pad = 0): Cover {
  const x = Math.max(0, x0 - pad) / photo.width;
  const y = Math.max(0, y0 - pad) / photo.height;
  return {
    x,
    y,
    width: Math.min(1 - x, (x1 - x0 + 2 * pad) / photo.width),
    height: Math.min(1 - y, (y1 - y0 + 2 * pad) / photo.height),
    color: "#14161a",
    style: "mosaic",
    ...(lineHeight ? { line: lineHeight / photo.height } : {}),
  };
}

/** The covers the server says to apply by default, minus any applied before (and maybe shown again since). */
export function autoCovers(text: TextRead, photo: { width: number; height: number }, applied: ReadonlySet<string>, all = false) {
  // all: the seller asked (Hide serials), so the medium finds the server only offers are covered too
  const found = (text.cover ?? []).filter((c) => (all || c.apply) && !applied.has(c.id));
  return { ids: found.map((c) => c.id), kinds: found.map((c) => c.kind), covers: found.map((c) => mosaic(c.box, c.line_height, photo)) };
}

/**
 * Hide serials, asked by the seller: every find that isn't on the photo now, the ones shown again included (the
 * seller asks, so what was applied before doesn't count). Also what to say: something always is.
 */
export function hideAgain(text: TextRead, photo: { width: number; height: number }, state: { covers?: { x: number; y: number; width: number }[] }) {
  const found = text.cover ?? [];
  const on = new Set(coversOnPhoto(found, photo, state).map((c) => c.id));
  const asked = autoCovers({ ...text, cover: found.filter((c) => !on.has(c.id)) }, photo, new Set(), true);
  const said: HideSaid = asked.covers.length > 0 ? "hidden" : on.size > 0 ? "already" : "none";
  return { ...asked, said };
}
export type HideSaid = "hidden" | "already" | "none" | "failed";
export const HIDE_SAID: Record<HideSaid, string> = {
  hidden: "Serial hidden.",
  already: "Serial numbers are already hidden.",
  none: "No serial numbers found.",
  failed: "The photo couldn't be read. Try again.",
};

/**
 * The read's covers that are on the photo now. Each is matched whatever its kind: a medium find (apply false)
 * gets there by Hide serials, so it is drawn as one too (all), and one that makes no cover is skipped.
 */
export function coversOnPhoto(found: CoverFound[], photo: { width: number; height: number }, state: { covers?: { x: number; y: number; width: number }[] }) {
  return found.filter((c) => {
    const [cover] = autoCovers({ status: "done", cover: [c] }, photo, new Set(), true).covers;
    if (!cover) return false;
    return (state.covers ?? []).some((d) => Math.abs(d.x - cover.x) < 1e-6 && Math.abs(d.y - cover.y) < 1e-6 && Math.abs(d.width - cover.width) < 1e-6);
  });
}

/** The ids of finds that one cover hides whole. One hidden only in part isn't: it still gets its own. */
export function coveredWhole(found: CoverFound[], photo: { width: number; height: number }, state: { covers?: { x: number; y: number; width: number; height: number }[] }): string[] {
  const over = 1e-6;
  return found.filter((c) => {
    const [need] = autoCovers({ status: "done", cover: [c] }, photo, new Set(), true).covers;
    return need && (state.covers ?? []).some((d) => d.x <= need.x + over && d.y <= need.y + over && d.x + d.width >= need.x + need.width - over && d.y + d.height >= need.y + need.height - over);
  }).map((c) => c.id);
}

/** UX Items §4: blurred, not covered, so the screen stays visibly lit. The server's boxes are already padded. */
export function screenCovers(text: TextRead, photo: { width: number; height: number }): Cover[] {
  return (text.screen ?? []).map((l) => mosaic(l.box, l.line_height, photo));
}

/** "Label photo: we couldn't check it for serials": the largest region read too poorly, in photo fractions. */
export function unreadLabel(text: TextRead, photo: { width: number; height: number }): [number, number][] | undefined {
  const area = (b: Box4) => (b[2] - b[0]) * (b[3] - b[1]);
  const largest = [...(text.unread ?? [])].filter((u) => u.lines >= 2).sort((a, b) => area(b.box) - area(a.box))[0];
  if (!largest) return undefined;
  const [x0, y0, x1, y1] = largest.box;
  return [[x0 / photo.width, y0 / photo.height], [x1 / photo.width, y1 / photo.height]];
}

/**
 * "Buyers can read what's on the screen": personal lines (a name, an email or phone, an address) were found,
 * or 3 or more readable lines. Text can't be told apart from a printed label, so until photos have shot slots
 * this is the rule for every photo. Older reads without the summary go by the covers and screen lines.
 */
export function screenHasText(text: TextRead): boolean {
  if (text.summary) return text.summary.personal || text.summary.lines >= 3;
  return (text.cover ?? []).some((c) => c.kind === "name" || c.kind === "contact" || c.kind === "address") || (text.screen?.length ?? 0) >= 3;
}

const KIND_NAMES: Record<CoverFound["kind"], string> = {
  serial: "Serial",
  "serial-like": "Serial",
  imei: "IMEI",
  barcode: "Barcode",
  name: "Device name",
  address: "Address",
  contact: "Contact details",
};

/** "Serial covered", "Serial and device name covered", "Serial, IMEI and barcode covered". */
export function coveredLine(kinds: CoverFound["kind"][]): string {
  const names = [...new Set(kinds.map((k) => KIND_NAMES[k]))];
  if (names.length === 0) return "";
  // Lower case after the first, except an acronym (IMEI)
  const lower = (n: string) => (n === n.toUpperCase() ? n : n.toLowerCase());
  const list = names.length === 1 ? names[0] : `${[names[0], ...names.slice(1, -1).map(lower)].join(", ")} and ${lower(names.at(-1)!)}`;
  return `${list[0].toUpperCase()}${list.slice(1)} covered`;
}

/** The edit with these covers added on top of the seller's own, as one step. */
/**
 * The edit with these covers added. Undefined when they don't all fit (MAX_COVERS a photo): never some of them,
 * because the seller would think every part found is hidden.
 */
export function withCovers(state: EditState, covers: Cover[]): EditState | undefined {
  if (covers.length === 0) return state;
  const all = [...(state.covers ?? []), ...covers];
  return all.length > MAX_COVERS ? undefined : edit(state, { covers: all });
}

/**
 * The editor hides what the read found: the edit with every cover added, and those finds marked done on this
 * device. Undefined when they don't all fit, and then nothing is marked, so Save all still holds the photo.
 */
export function hideFound(state: EditState, found: { ids: string[]; covers: Cover[] }, markApplied: (ids: string[]) => void): EditState | undefined {
  const next = withCovers(state, found.covers);
  if (next) markApplied(found.ids);
  return next;
}

/** Said when the parts found don't fit in one photo's edit. */
export const TOO_MANY_LINE = "Too many parts to hide automatically; check this photo.";

/** The edit without these covers (Show), matched by place, so the seller's own covers stay. */
export function withoutCovers(state: EditState, covers: Cover[]): EditState {
  const same = (a: Cover, b: Cover) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.width - b.width) < 1e-6 && Math.abs(a.height - b.height) < 1e-6;
  return edit(state, { covers: (state.covers ?? []).filter((c) => !covers.some((d) => same(c, d))) });
}

/** What was applied or answered on this device, per photo: auto-covered ids, and whether the screen note was seen. */
export function textMemory(key: string) {
  const name = memoryName(key);
  let saved: { applied?: string[]; screenSeen?: boolean; labelSeen?: boolean } = {};
  try {
    saved = JSON.parse(localStorage.getItem(name) ?? "{}") as typeof saved;
  } catch {
    // Storage off or damaged: as if new
  }
  const write = (next: typeof saved) => {
    saved = next;
    try {
      localStorage.setItem(name, JSON.stringify(next));
    } catch {
      // Storage off: it may ask again another visit
    }
  };
  return {
    applied: new Set(saved.applied ?? []),
    screenSeen: saved.screenSeen === true,
    labelSeen: saved.labelSeen === true,
    markLabelSeen: () => write({ ...saved, labelSeen: true }),
    markApplied: (ids: string[]) => write({ ...saved, applied: [...new Set([...(saved.applied ?? []), ...ids])] }),
    markScreenSeen: () => write({ ...saved, screenSeen: true }),
  };
}

const memoryName = (key: string) => `studio.text.${key}`;
const asideName = (key: string) => `studio.text-before.${key}`;

/**
 * A photo was retaken: what was handled belongs to the old one, and a find on the new one can have the same id, so it
 * would pass for one the seller showed again. The whole note is put aside as it is, whatever it holds, for Undo.
 */
export function putMemoryAside(key: string) {
  const before = read(memoryName(key));
  try {
    localStorage.removeItem(memoryName(key));
    if (before) localStorage.setItem(asideName(key), before);
    else localStorage.removeItem(asideName(key));
  } catch {
    // Storage full or off: after Undo it may hide a part once more
  }
}

/** The seller answered about hidden parts after a retake: the finds are looked at as on a photo never read before. */
export function forgetFinds(key: string) {
  try {
    localStorage.removeItem(memoryName(key));
  } catch {
    // Storage off: nothing was kept
  }
}

/** Undo of the retake: as it was for the earlier photo. */
export function bringBackMemory(key: string) {
  const before = read(asideName(key));
  try {
    localStorage.removeItem(memoryName(key));
    if (before) localStorage.setItem(memoryName(key), before);
    localStorage.removeItem(asideName(key));
  } catch {
    // As above
  }
}

function read(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
