import { withCutout, type EditState } from "../editor/editState";

/**
 * The photo's cutout, for an edit that has none yet. An edit's own cutout is never replaced, also not by a newer one:
 * taps make cutouts of their own, so another number may lack what was erased here and show it again.
 */
export const landCutout = (state: EditState, cutoutRevision: number): EditState =>
  state.source.cutoutRevision === null ? withCutout(state, cutoutRevision) : state;
