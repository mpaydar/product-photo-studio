import type { EditState } from "../editor/editState";
import { croppedSize, type Size } from "../editor/geometry";
import type { FileFormat } from "../editor/render";

export interface SizePreset {
  name: string;
  detail: string;
  output: EditState["output"];
  /** Goes into the file name. */
  slug: string;
  /** Also offered while saving. */
  common: boolean;
}

export const SIZES: SizePreset[] = [
  { name: "eBay", detail: "1600 × 1600", output: { width: 1600, height: 1600 }, slug: "ebay", common: true },
  { name: "Facebook", detail: "1200 × 1200", output: { width: 1200, height: 1200 }, slug: "facebook", common: true },
  { name: "Square", detail: "1080 × 1080", output: { width: 1080, height: 1080 }, slug: "square", common: true },
  { name: "Original", detail: "Same as the photo", output: null, slug: "edited", common: true },
  { name: "Portrait", detail: "1080 × 1350", output: { width: 1080, height: 1350 }, slug: "portrait", common: false },
  { name: "Story", detail: "1080 × 1920", output: { width: 1080, height: 1920 }, slug: "story", common: false },
];

export const sizeOf = ({ output }: EditState): SizePreset | undefined =>
  SIZES.find((s) => s.output?.width === output?.width && s.output?.height === output?.height);

const LAST_SIZE = "studio.lastSize";

/** The size the seller chose last, or eBay the first time, as agreed. */
export function lastSize(): EditState["output"] {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_SIZE) ?? "undefined") as EditState["output"] | undefined;
    if (saved === null || SIZES.some((s) => s.output?.width === saved?.width && s.output?.height === saved?.height)) return saved ?? SIZES[0].output;
  } catch {
    // Nothing remembered
  }
  return SIZES[0].output;
}

/** Chooses a size and remembers it for the next photo. */
export function chooseSize(state: EditState, output: EditState["output"]): Partial<EditState> {
  try {
    localStorage.setItem(LAST_SIZE, JSON.stringify(output));
  } catch {
    // Not remembered, which only costs a tap next time
  }
  return withSize(state, output);
}

/** A new shape needs a new position: the item centered with a little space, or the whole photo. */
export const withSize = (state: EditState, output: EditState["output"]): Partial<EditState> => ({
  output,
  subject: state.source.removeBackground && output ? { mode: "fit", padding: 0.05 } : { mode: "manual", x: 0.5, y: 0.5, scale: 1 },
});

export function fileName(photoName: string, state: EditState, format: FileFormat): string {
  const base = photoName.replace(/\.[^.]+$/, "").replace(/[\s/\\&#]+/g, "-").replace(/^-+|-+$/g, "") || "photo";
  return `${base}-${sizeOf(state)?.slug ?? "edited"}.${format}`;
}

/** The eBay-safe copy's name, always ending "-ebay-safe": laptop-ebay-safe.jpg, laptop-square-ebay-safe.jpg. */
export function safeName(normal: string): string {
  const dot = normal.lastIndexOf(".");
  const base = normal.slice(0, dot);
  return `${base}${base.endsWith("-ebay") ? "-safe" : "-ebay-safe"}${normal.slice(dot)}`;
}

/**
 * Over "Fix for eBay and save": the problem it fixes, named, and what the copy leaves out.
 * "Not allowed on eBay: added text. The copy leaves out “Like new”." `rules`: the broken rules' own words ("no added text").
 */
export function ebayFixLine(rules: string[], texts: string[]): string {
  const problems = [...new Set(rules.map((r) => r.trim().replace(/^no /i, "").replace(/\.$/, "")).filter(Boolean))];
  const what = `Not allowed on eBay: ${problems.length ? problems.join(", ") : "added text"}.`;
  const words = texts.map((t) => t.trim()).filter(Boolean).map((t) => `“${t.length > 30 ? `${t.slice(0, 29)}…` : t}”`);
  if (words.length === 0) return what;
  const list = words.length <= 2 ? words.join(" and ") : `${words.slice(0, 2).join(", ")} and ${words.length - 2} more`;
  return `${what} The copy leaves out ${list}.`;
}

/** Where the photo is going: eBay when its size or the seller's last choice says so. Notes are only for eBay. */
export const photoMarket = (state: EditState, last: string | undefined) => (sizeOf(state)?.slug === "ebay" || last === "ebay" ? "ebay" : "other");

const EBAY_MAX_BYTES = 12_000_000;
const SMALL_SIDE = 500;

/** The first thing worth knowing about a finished file. None of these stop anyone from saving. */
export function saveCheck(
  state: EditState,
  photo: Size,
  file: { bytes: number; format: FileFormat; reduced: boolean },
  removing: boolean,
): { text: string; warn: boolean } | undefined {
  const warn = (text: string) => ({ text, warn: true });
  const ebay = sizeOf(state)?.slug === "ebay";
  const { width, height } = croppedSize(state, photo);
  if (removing) return warn("The background is still being removed. This file shows the original background.");
  // The file itself is always 1600 pixels, so what matters is how far the photo was enlarged
  if (ebay && Math.max(width, height) < SMALL_SIDE) return warn("This photo is small and may look blurry on eBay.");
  if (ebay && file.bytes > EBAY_MAX_BYTES) return warn("Too large for eBay, which allows 12 MB. Choose JPG.");
  if (file.reduced) return warn("Made smaller, because the full size is too large for this device.");
  if (file.format === "png" && state.source.removeBackground && (state.background.kind !== "transparent" || state.shadow)) {
    return { text: "No background or shadow, to place on your own.", warn: false };
  }
  if (file.format === "jpg" && state.source.removeBackground && state.background.kind === "transparent") {
    return { text: "Transparent parts become white.", warn: false };
  }
  // Added text gets its own note, naming eBay's rule, in the Save sheet
  return ebay && !state.texts.some((t) => t.text.trim()) ? { text: "Good for eBay.", warn: false } : undefined;
}

/**
 * What a file is drawn from. A transparent PNG keeps everything done to the item (crop, looks, covers, text)
 * and leaves out what goes behind it, the background and the floor shadow (UX, 2026-12-22): the seller is
 * placing it elsewhere. A photo with its real background has nothing to leave out.
 */
export function fileState(state: EditState, format: FileFormat): EditState {
  if (format !== "png" || !state.source.removeBackground) return state;
  return { ...state, background: { kind: "transparent" }, shadow: null };
}
