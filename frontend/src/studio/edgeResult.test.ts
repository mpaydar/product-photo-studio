import { expect, it } from "vitest";
import { edit, newEditState, type EditState } from "../editor/editState";
import { change, endGroup, startHistory, undo } from "../lib/history";
import { edgeResultHolds } from "./edgeResult";

const cut = (revision: number): EditState => newEditState(revision);
const refined = endGroup(change(startHistory(cut(1)), cut(2)));
const at = (history: typeof refined, tool = "touchup") => ({ before: history.past.at(-1), now: history.present, tool });

it("keeps an Edge result while the refine is the last step", () => {
  expect(edgeResultHolds(at(refined), at(refined), true)).toBe(true);
});

it("drops it at the next edit, whose step its Undo would take back instead", () => {
  const erased = endGroup(change(refined, edit(refined.present, { adjust: { brightness: 0.1, contrast: 0 } })));
  expect(undo(erased).present.source.cutoutRevision).toBe(2);
  expect(edgeResultHolds(at(refined), at(erased), true)).toBe(false);
});

it("drops it when the refine is undone another way, or another tool opens", () => {
  expect(edgeResultHolds(at(refined), at(undo(refined)), true)).toBe(false);
  expect(edgeResultHolds(at(refined), at(refined, "light"), true)).toBe(false);
});

it("doesn't offer to undo an edit made just before the result was shown", () => {
  const erased = endGroup(change(refined, edit(refined.present, { adjust: { brightness: 0.1, contrast: 0 } })));
  expect(edgeResultHolds(at(erased), at(erased), true)).toBe(false);
  // Nothing to undo: the line only says that no edge was found
  expect(edgeResultHolds(at(erased), at(erased), false)).toBe(true);
});
