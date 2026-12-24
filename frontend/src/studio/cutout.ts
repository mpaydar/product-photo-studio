import { withCutout, type EditState } from "../editor/editState";

/** What made each cutout the server keeps, and the one it was made on: a tap or the edge brush starts from another. */
export type CutoutSources = Record<string, { source: string | null; based_on: number | null }>;

/** The background removal a cutout comes from, through the taps and brushes made on it. */
function first(cutout: number, sources: CutoutSources): number {
  const on = sources[cutout]?.based_on;
  return typeof on === "number" && on < cutout ? first(on, sources) : cutout;
}

/**
 * The photo's newest cutout, for an edit without one, or with one of an earlier background removal (after a retake).
 * Never in place of one from the same removal: a tap makes a cutout of its own, and Undo goes back to the one before,
 * which then has the lower number but is the one the seller wants.
 */
export function landCutout(state: EditState, newest: number, sources: CutoutSources = {}): EditState {
  const own = state.source.cutoutRevision;
  if (own !== null && (own >= newest || first(own, sources) === first(newest, sources))) return state;
  return withCutout(state, newest);
}
