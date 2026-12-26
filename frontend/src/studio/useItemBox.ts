import { useEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { START_BOX, type ItemBox } from "./itemBox";
import { boxNote, noteKey, fetchBoxes, sendBox, withBoxResult, type CutoutBoxes } from "./itemBoxServer";

export type ItemBoxTool = ReturnType<typeof useItemBox>;

const same = (a: ItemBox, b: ItemBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
let sends = 0;

/**
 * The box around the item, for the cutout on the screen. The box belongs to the cutout version, so Undo brings the
 * earlier one back by itself. `first`: what the photo's own answer said; undefined from a server without boxes.
 */
export function useItemBox({ imageId, first, state, active, onEdit, onEnd }: {
  imageId?: string;
  first?: CutoutBoxes;
  state: EditState;
  /** Fix cutout is open: leaving it leaves the box as it was. */
  active: boolean;
  onEdit: (state: EditState, group?: string) => void;
  onEnd: () => void;
}) {
  const [learned, setLearned] = useState<CutoutBoxes>();
  const [draft, setDraft] = useState<ItemBox>();
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [closed, setClosed] = useState<string>();
  const latest = useRef({ state, onEdit, onEnd });
  latest.current = { state, onEdit, onEnd };

  const revision = state.source.cutoutRevision;
  const boxes = first && { ...first, ...learned };
  const result = revision !== null ? boxes?.[revision] : undefined;
  const known = result !== undefined;
  const can = Boolean(imageId && boxes && revision !== null && state.source.removeBackground);

  // A version made since by a tap, an edge or another device: asked for once
  useEffect(() => {
    if (!can || known) return;
    let current = true;
    fetchBoxes(imageId!).then((b) => current && b && setLearned((l) => ({ ...l, ...b })), () => {});
    return () => {
      current = false;
    };
  }, [can, known, imageId, revision]);

  const cancel = () => {
    setDraft(undefined);
    setProblem(undefined);
  };
  useEffect(() => {
    if (!active) cancel();
  }, [active]);

  const send = async (box: ItemBox | null) => {
    if (!imageId || revision === null || working) return;
    setWorking(true);
    setProblem(undefined);
    try {
      const made = await sendBox(imageId, box, revision);
      if (made.boxes) setLearned((l) => ({ ...l, ...made.boxes }));
      const next = withBoxResult(latest.current.state, revision, made.revision);
      if (next && made.revision !== revision) {
        latest.current.onEdit(next, `box-${++sends}`);
        latest.current.onEnd();
      }
      setDraft(undefined);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "The box couldn't be changed. Try again.");
      // From the message on the photo, the panel isn't open: it opens to say what went wrong
      setDraft((d) => d ?? box ?? result?.box ?? START_BOX);
    } finally {
      setWorking(false);
    }
  };

  return {
    can,
    had: Boolean(result),
    draft,
    changed: Boolean(draft && !(result && same(draft, result.box))),
    working,
    problem,
    note: draft || closed === noteKey(result) ? undefined : boxNote(result),
    open: () => setDraft(result?.box ?? START_BOX),
    move: (box: ItemBox) => {
      if (!working) setDraft(box);
    },
    use: () => void (draft && send(draft)),
    whole: () => void send(null),
    cancel,
    closeNote: () => setClosed(noteKey(result)),
  };
}
