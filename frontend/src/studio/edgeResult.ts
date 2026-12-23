import type { EditState } from "../editor/editState";

/** Where the editor is while an Edge result shows. */
export interface EdgeStep {
  /** The newest state Undo goes back to. */
  before?: EditState;
  now: EditState;
  tool: string;
}

/**
 * An Edge result stays until the next edit or another tool. With an Undo, the last step must also be the one that
 * changed the cutout: after any other edit, Undo would take back that edit and leave the refine.
 */
export const edgeResultHolds = (shown: EdgeStep, at: EdgeStep, undo: boolean): boolean =>
  shown.before === at.before && shown.tool === at.tool
  && (!undo || at.before?.source.cutoutRevision !== at.now.source.cutoutRevision);
