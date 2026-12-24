import { expect, it } from "vitest";
import { holdsFiles, startsUnverified } from "./saveHold";

const none = { unverified: false, goOn: false, checking: false, waiting: 0, anyway: false };

it("couldn't check for a newer copy: every file waits until the seller says to go on (the eBay-safe copy too)", () => {
  expect(holdsFiles({ ...none, unverified: true })).toBe(true);
  expect(holdsFiles({ ...none, unverified: true, goOn: true })).toBe(false);
  expect(holdsFiles(none)).toBe(false);
});

it("the other reasons still hold", () => {
  expect(holdsFiles({ ...none, checking: true })).toBe(true);
  expect(holdsFiles({ ...none, waiting: 2 })).toBe(true);
  expect(holdsFiles({ ...none, waiting: 2, anyway: true })).toBe(false);
  expect(holdsFiles({ ...none, unverified: true, goOn: true, checking: true })).toBe(true);
});

it("a sheet opened at once after an unchecked opening starts with the warning", () => {
  expect(startsUnverified("unchecked")).toBe(true);
  expect(startsUnverified("same")).toBe(false);
  expect(startsUnverified("replaced")).toBe(false);
  expect(startsUnverified(undefined)).toBe(false);
});
