import { expect, it } from "vitest";
import { change, startHistory, undo } from "../lib/history";
import { edit, newEditState } from "./editState";
import { applyLook, currentLook, LOOKS } from "./looks";

const look = (id: string) => LOOKS.find((l) => l.id === id)!;

it("recognizes each look after applying it", () => {
  for (const l of LOOKS) expect(currentLook(applyLook(newEditState(1), l))).toBe(l);
  expect(currentLook(newEditState(1))).toBeUndefined();
});

it("keeps a chosen size, except for eBay ready", () => {
  const story = edit(newEditState(1), { output: { width: 1080, height: 1920 } });
  expect(applyLook(story, look("graphite")).output).toEqual(story.output);
  expect(applyLook(story, look("ebay")).output).toEqual({ width: 1600, height: 1600 });
});

it("is undone in one step", () => {
  const start = newEditState(1);
  expect(undo(change(startHistory(start), applyLook(start, look("ebay")))).present).toBe(start);
});
