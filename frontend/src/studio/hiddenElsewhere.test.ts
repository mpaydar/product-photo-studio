import { beforeEach, expect, it, vi } from "vitest";
import { newEditState, readEditState, type EditState } from "../editor/editState";
import type { Current } from "./currentEdit";

let newest: Current | "slow" | "unsure";
let here: EditState | undefined;
vi.mock("./currentEdit", () => ({ currentEdit: async (_photo: unknown, _wait: unknown, onBoth: () => void) => {
  if (newest === "unsure") onBoth();
  return newest === "slow" || newest === "unsure" ? new Promise(() => {}) : newest;
} }));
vi.mock("./edits", () => ({ localEdit: () => here && { state: here, base: 1, unsent: false } }));
const { hiddenElsewhere } = await import("./hiddenElsewhere");

const photo = { key: "k", imageId: "k" };
const plain = newEditState(1);
const hidden = readEditState({ ...plain, covers: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.1, color: "#14161a" }] });
const found = (state: EditState): Current => ({ kind: "edit", state, unasked: false });
beforeEach(() => { here = undefined; });

it("a part hidden elsewhere that still shows here is said first", async () => {
  newest = found(hidden);
  expect(await hiddenElsewhere(photo, plain)).toBe("hidden");
  newest = { kind: "both" };
  expect(await hiddenElsewhere(photo, plain)).toBe("hidden");
});
it("the same look, or a part hidden only here, saves at once", async () => {
  newest = found(hidden);
  expect(await hiddenElsewhere(photo, hidden)).toBe("clear");
  newest = found(plain);
  expect(await hiddenElsewhere(photo, hidden)).toBe("clear");
});
it("a slow server isn't waited for, but another window of this browser is known at once", async () => {
  newest = "slow";
  expect(await hiddenElsewhere(photo, plain, 20)).toBe("unasked");
  newest = "unsure";
  expect(await hiddenElsewhere(photo, plain, 20)).toBe("hidden");
  newest = "slow";
  here = hidden;
  expect(await hiddenElsewhere(photo, plain, 20)).toBe("hidden");
});
it("a server that can't be reached: not known, so the seller is told", async () => {
  newest = { kind: "unread" };
  expect(await hiddenElsewhere(photo, plain)).toBe("unasked");
  newest = { kind: "edit", state: plain, unasked: true };
  expect(await hiddenElsewhere(photo, plain)).toBe("unasked");
  newest = { kind: "edit", state: hidden, unasked: true };
  expect(await hiddenElsewhere(photo, plain)).toBe("hidden");
});

it("retaken on another device: never goes, also with nothing hidden, or hidden here in another window", async () => {
  newest = { kind: "retaken" };
  expect(await hiddenElsewhere(photo, plain)).toBe("retaken");
  here = hidden;
  expect(await hiddenElsewhere(photo, plain)).toBe("retaken");
});
