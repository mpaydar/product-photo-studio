import { useEffect, useRef } from "react";
import type { EditState } from "../editor/editState";

/**
 * Saves at once when the edit goes on to another cutout: a tap's or an edge's answer, or its Undo. A phone may close
 * the page before the usual wait is over, and what the seller confirmed would be gone.
 */
export function useSaveCutout(state: EditState, save: (state: EditState) => void) {
  const cutout = state.source.cutoutRevision;
  const was = useRef(cutout);
  useEffect(() => {
    if (was.current === cutout) return;
    was.current = cutout;
    save(state);
    // The state this cutout came in with; later changes wait as usual
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutout]);
}
