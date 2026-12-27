import { expect, it } from "vitest";
import { forcedAnswers } from "../camtest";
import type { CheckAnswer } from "../checks";
import { appTip, labelsOf } from "./appTip";

const LEVEL: CheckAnswer[] = [{ id: "angle", ok: true }, { id: "level", ok: true }];
const marks = (answers: CheckAnswer[]) => labelsOf(answers).map((l) => l.mark).join(" ");
const allRight = forcedAnswers("blur").map((a) => ({ id: a.id, ok: true }));

it("a fault or a hint is said before Ready; not ready and nothing to say is silence", () => {
  expect(appTip({ tip: "Hold still", loud: true, ready: false })).toEqual({ text: "Hold still", tone: "fix" });
  expect(appTip({ tip: "More light will look better", loud: false, ready: true })).toEqual({ text: "Ready. More light will look better", tone: "hint" });
  expect(appTip({ tip: "More light will look better", loud: false, ready: false })?.text).toBe("More light will look better");
  expect(appTip({ loud: false, ready: true })).toEqual({ text: "Ready", tone: "ready" });
  expect(appTip({ loud: false, ready: false })).toBeUndefined();
});

it("four ticks only when every check has answered well", () => {
  expect(marks([...allRight, ...LEVEL])).toBe("right right right right");
});

it("no reading is never a tick: no motion, and no frame yet", () => {
  expect(marks(allRight)).toBe("none right right right");
  expect(marks(LEVEL)).toBe("right none none none");
  expect(marks([])).toBe("none none none none");
});

it("a fault that holds Ready back is marked apart from a hint that doesn't", () => {
  expect(marks([...forcedAnswers("cut-off"), ...LEVEL])).toBe("right fix right right");
  expect(marks([...forcedAnswers("small"), ...LEVEL])).toBe("right hint right right");
  expect(marks([...forcedAnswers("glare"), ...LEVEL])).toBe("right right hint right");
  expect(marks([...allRight, { id: "angle", ok: true }, { id: "level", ok: false }])).toBe("fix right right right");
  expect(marks([...allRight, ...LEVEL, { id: "shake", ok: false }])).toBe("right right right fix");
});

it("with the glass the first label is Angle, and stands for both", () => {
  expect(labelsOf([...allRight, ...LEVEL], true).map((l) => `${l.name} ${l.mark}`).slice(0, 2)).toEqual(["Angle right", "Distance right"]);
  expect(labelsOf([...allRight, { id: "angle", ok: true }, { id: "level", ok: false }], true)[0]).toEqual({ name: "Angle", mark: "fix" });
  expect(labelsOf(allRight, true)[0]).toEqual({ name: "Angle", mark: "none" });
  expect(labelsOf(allRight)[0].name).toBe("Level");
});
