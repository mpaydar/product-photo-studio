import type { EditState, Stroke } from "../editor/editState";
import { mergeCovers, sameCovers } from "./mergeCovers";
import { showsMore } from "./shownPart";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const without = (strokes: Stroke[], other: Stroke[]) => strokes.filter((s) => !other.some((o) => same(o, s)));
const otherCutout = (mine: EditState, other: EditState) =>
  other.source.cutoutRevision !== null && mine.source.cutoutRevision !== other.source.cutoutRevision;

const keepsBackground = (mine: EditState, other: EditState) => !mine.source.removeBackground && other.source.removeBackground;

/** One line on what a version hides, erased, cropped or turned, next to the other one. */
export function aboutVersion(state: EditState, other: EditState): string {
  const { x, y, width, height } = state.crop;
  const hidden = state.covers?.length ?? 0;
  const brushed = (mode: Stroke["mode"]) => state.brush.some((s) => s.mode === mode);
  const parts = [
    hidden > 0 && `${hidden} part${hidden === 1 ? "" : "s"} hidden`,
    brushed("erase") && "erased by brush",
    brushed("restore") && "parts brought back",
    // What was tapped away is in the cutout; nobody can tell from its number on which of the two it was
    state.source.cutoutRevision !== null && otherCutout(state, other) && "different cutout",
    keepsBackground(state, other) && "with its background",
    (x > 0 || y > 0 || width < 1 || height < 1) && "cropped",
    state.orient.rotate !== 0 && "turned",
    state.orient.flip && "mirrored",
  ].filter((part) => part !== false);
  const line = parts.join(" · ") || "Nothing hidden or erased";
  return line[0].toUpperCase() + line.slice(1);
}

/** A part hidden on `other` isn't hidden as well on `mine`. */
export function showsHidden(mine: EditState, other: EditState): boolean {
  const both = mergeCovers(mine.covers, other.covers), own = mergeCovers(mine.covers, undefined);
  return !both || !own || !sameCovers(both, own);
}

/** `mine` may show something erased on `other`: by brush, by tap (in its cutout), or brought back only here. */
export function mayShowErased(mine: EditState, other: EditState): boolean {
  return otherCutout(mine, other) || keepsBackground(mine, other)
    || without(other.brush, mine.brush).some((s) => s.mode === "erase")
    || without(mine.brush, other.brush).some((s) => s.mode === "restore");
}

/** `mine` shows a part of the photo that is cropped away on `other`. */
export const showsCropped = showsMore;

/** What `mine` shows that `other` doesn't, for the seller to check before keeping or saving it. */
export const whatShows = (mine: EditState, other: EditState): string[] => [
  showsHidden(mine, other) && "shows a part that's hidden on the other one.",
  mayShowErased(mine, other) && "may show a part that's erased on the other one.",
  showsCropped(mine, other) && "shows a part that's cropped away on the other one.",
].filter((line) => line !== false);
