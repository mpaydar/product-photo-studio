import { expect, it } from "vitest";
import { change, endGroup, redo, startHistory, undo } from "./history";

it("undoes a whole slider drag in one step", () => {
  let h = startHistory(0);
  for (const value of [1, 2, 3]) h = change(h, value, "brightness");
  h = endGroup(h);
  h = change(h, 4, "brightness");
  expect(h.past).toEqual([0, 3]);
  h = undo(h);
  expect(h.present).toBe(3);
  h = undo(h);
  expect(h.present).toBe(0);
  expect(redo(h).present).toBe(3);
});

it("keeps different controls as separate steps", () => {
  const h = change(change(startHistory(0), 1, "brightness"), 2, "contrast");
  expect(h.past).toEqual([0, 1]);
});

it("starts a new step after undo, and drops the undone changes", () => {
  let h = change(startHistory(0), 1, "brightness");
  h = change(undo(h), 5, "brightness");
  expect(h).toMatchObject({ past: [0], present: 5, future: [] });
});

it("keeps the last 100 steps", () => {
  let h = startHistory(0);
  for (let i = 1; i <= 150; i++) h = change(h, i);
  expect(h.past).toHaveLength(100);
  expect(h.past[0]).toBe(50);
});
