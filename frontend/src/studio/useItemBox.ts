import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { START_BOX, type ItemBox } from "./itemBox";
import { boxProblem, changedMeanwhile, fetchBoxes, knownReason, newestVersion, noteKey, noteNow, sendBox, withBoxResult, type CutoutBoxes } from "./itemBoxServer";
import { NoLongerWanted, untilThereIsRoom } from "./lowMemory";

export type ItemBoxTool = ReturnType<typeof useItemBox>;

const same = (a: ItemBox, b: ItemBox) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
let sends = 0;

/**
 * The box around the item, for the cutout on the screen. The box belongs to the cutout version, so Undo brings the
 * earlier one back by itself. `first`: what the photo's own answer said; undefined from a server without boxes.
 */
export function useItemBox({ imageId, first, state, active, onEdit, onEnd, undone }: {
  imageId?: string;
  first?: CutoutBoxes;
  state: EditState;
  /** Fix cutout is open: leaving it leaves the box as it was. */
  active: boolean;
  onEdit: (state: EditState, group?: string) => void;
  onEnd: () => void;
  /** Counts each Undo and Redo: a box that waits for a busy server is dropped then. */
  undone?: { readonly current: number };
}) {
  const [learned, setLearned] = useState<CutoutBoxes>();
  const [draft, setDraft] = useState<ItemBox>();
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<{ says: string; reason?: string; box: ItemBox | null }>();
  const [sent, setSent] = useState<ItemBox | null>();
  const [closed, setClosed] = useState<string>();
  const latest = useRef({ state, onEdit, onEnd });
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => void (left.current = true);
  }, []);

  const revision = state.source.cutoutRevision;
  const boxes = first && { ...first, ...learned };
  const result = revision !== null ? boxes?.[revision] : undefined;
  // A tap's version stays known after its Undo, also before the server's list has brought it
  const highest = useRef(0);
  // Before anything else can run: an answer that arrives right after a stroke must find the edit with that stroke
  useLayoutEffect(() => {
    latest.current = { state, onEdit, onEnd };
    highest.current = Math.max(highest.current, revision ?? 0);
  });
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
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) cancel();
  }

  /** Shows another cutout version as a step of its own, so Undo brings this one back. */
  const show = (from: number, to: number) => {
    const next = to === from ? undefined : withBoxResult(latest.current.state, from, to);
    if (!next) return;
    latest.current.onEdit(next, `box-${++sends}`);
    latest.current.onEnd();
  };

  /** The server has a cutout this page didn't know: it comes on the screen. Gives what to say. */
  const loadNewest = async (id: string, from: number, err: unknown) => {
    const now = await fetchBoxes(id).catch(() => undefined);
    if (!now) return "This cutout was changed somewhere else, and we couldn't load it. Check your connection, then try again.";
    setLearned((l) => ({ ...l, ...now }));
    show(from, newestVersion(now, from));
    return boxProblem(err);
  };

  /**
   * While the server is busy, the same box again. After an Undo or once the photo is left it isn't wanted any more:
   * nothing then. A tap or an edge that came in meanwhile keeps the box: it goes on that cutout.
   */
  const sendWhenRoom = async (id: string, box: ItemBox | null, on: number) => {
    const undos = undone?.current;
    const shown = () => latest.current.state.source.cutoutRevision;
    for (let from = on; ; ) {
      try {
        const made = await untilThereIsRoom(() => sendBox(id, box, from, newestVersion(boxes, highest.current)), () => !left.current && undone?.current === undos && shown() === from);
        return { ...made, from };
      } catch (err) {
        if (!(err instanceof NoLongerWanted)) throw err;
        const now = shown();
        if (left.current || undone?.current !== undos || now === null) return undefined;
        from = now;
      }
    }
  };

  const send = async (box: ItemBox | null) => {
    if (!imageId || revision === null || working) return;
    setWorking(true);
    setProblem(undefined);
    setSent(box);
    setClosed(undefined);
    try {
      const made = await sendWhenRoom(imageId, box, revision);
      if (made?.boxes) setLearned((l) => ({ ...l, ...made.boxes }));
      if (made) show(made.from, made.revision);
      setDraft(undefined);
    } catch (err) {
      const says = changedMeanwhile(err) ? await loadNewest(imageId, latest.current.state.source.cutoutRevision ?? revision, err) : boxProblem(err);
      setProblem({ says, reason: knownReason(err), box });
      // From the message on the photo, the panel isn't open: it opens to say what went wrong
      setDraft((d) => d ?? box ?? result?.box ?? START_BOX);
    } finally {
      setWorking(false);
    }
  };

  return {
    can,
    had: Boolean(result && (!result.failed || !result.box)),
    draft,
    changed: Boolean(draft && !(result && !result.failed && result.box && same(draft, result.box))),
    working,
    problem: problem?.says,
    note: noteNow({ active, choosing: Boolean(draft), problem, sent, result, closed }),
    /** The reason, when the note is about a box that couldn't be sent and there is one to tell. */
    noteSays: active ? undefined : problem?.reason,
    /** A box that couldn't be sent is still drawn, and stays. */
    open: () => setDraft((d) => d ?? result?.box ?? START_BOX),
    move: (box: ItemBox) => {
      if (!working) setDraft(box);
    },
    use: () => void (draft && send(draft)),
    whole: () => void send(null),
    /** What couldn't be done, once more. */
    again: () => void (problem ? send(problem.box) : result?.failed && send(result.box)),
    cancel,
    closeNote: () => (problem ? cancel() : setClosed(noteKey(result))),
  };
}
