import { expect, it } from "vitest";
import { edit, newEditState } from "../editor/editState";
import { erasedShowsAgain } from "./ToolPanel";

const erased = edit(newEditState(1), { brush: [{ mode: "erase", size: 0.05, points: [0.1, 0.1, 0.2, 0.2] }] });
const whole = (s: typeof erased) => edit(s, { source: { ...s.source, removeBackground: false } });

it("says erased parts show again only with the whole photo shown", () => {
  expect(erasedShowsAgain(erased)).toBe(false);
  expect(erasedShowsAgain(whole(erased))).toBe(true);
  expect(erasedShowsAgain(whole(newEditState(1)))).toBe(false);
  const restoredOnly = edit(newEditState(1), { brush: [{ mode: "restore", size: 0.05, points: [0.1, 0.1] }] });
  expect(erasedShowsAgain(whole(restoredOnly))).toBe(false);
  expect(erasedShowsAgain(edit(newEditState(null), { brush: erased.brush }))).toBe(false);
});
