import { beforeEach, expect, it, vi } from "vitest";
import { bringBackMemory, putMemoryAside, textMemory } from "./textRead";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
});
const applied = (key = "k") => [...textMemory(key).applied];

it("a retaken photo starts with nothing handled: a find on it can have the old photo's id", () => {
  textMemory("k").markApplied(["c1"]);
  textMemory("k").markScreenSeen();
  textMemory("k").markLabelSeen();
  textMemory("other").markApplied(["c1"]);
  putMemoryAside("k");
  expect(applied()).toEqual([]);
  expect(textMemory("k").screenSeen).toBe(false);
  expect(textMemory("k").labelSeen).toBe(false);
  expect(applied("other")).toEqual(["c1"]);
});

it("Undo of the retake brings back what was handled on the earlier photo, and nothing of the new one", () => {
  textMemory("k").markApplied(["c1"]);
  putMemoryAside("k");
  textMemory("k").markApplied(["c1", "c2"]);
  bringBackMemory("k");
  expect(applied()).toEqual(["c1"]);
  // Nothing was handled before: a find is hidden again rather than left showing
  putMemoryAside("n");
  textMemory("n").markApplied(["c1"]);
  bringBackMemory("n");
  expect(applied("n")).toEqual([]);
});

it("puts the whole note aside, also what a later version keeps in it", () => {
  const note = JSON.stringify({ applied: ["x"], screenSeen: true, later: { a: 1 } });
  store.set("studio.text.k", note);
  putMemoryAside("k");
  bringBackMemory("k");
  expect(store.get("studio.text.k")).toBe(note);
  expect([...store.keys()]).toEqual(["studio.text.k"]);
});

it("Undo goes back one photo only: an older photo's note never comes back", () => {
  textMemory("k").markApplied(["x"]);
  putMemoryAside("k");
  // Retaken again with nothing handled in between
  putMemoryAside("k");
  bringBackMemory("k");
  expect(applied()).toEqual([]);
});

it("keep-covers' expected and shown go aside with the retake and come back with its Undo", () => {
  textMemory("k").markApplied(["c1", "c2"]);
  textMemory("k").markShown(["c2"]);
  putMemoryAside("k");
  expect([...textMemory("k").expected]).toEqual([]);
  expect([...textMemory("k").shown]).toEqual([]);
  textMemory("k").markApplied(["n1"]);
  bringBackMemory("k");
  expect([...textMemory("k").expected].sort()).toEqual(["c1", "c2"]);
  expect([...textMemory("k").shown]).toEqual(["c2"]);
});
