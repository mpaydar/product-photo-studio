import { expect, it } from "vitest";
import { bothLine, changedLine, shortName, unaskedLine, unreadLine } from "./saveAll";

it("photos left out are named, at most three, in UX's words", () => {
  expect(unreadLine(["Front"])).toBe("Not saved: Front. It has no copy on this device and we can't reach the server.");
  expect(unreadLine(["Front", "Back"], true)).toBe("Still can't reach the server. Not saved: Front, Back. They have no copy on this device and we can't reach the server.");
  expect(unreadLine(["A", "B", "C", "D", "E"])).toContain("Not saved: A, B, C and 2 more. They have");
  expect(changedLine(["Front"])).toBe("Not saved: Front. You changed it while it was being saved.");
  expect(changedLine(["Front", "Back"])).toBe("Not saved: Front, Back. You changed them while they were being saved.");
  expect(bothLine(["Front"])).toBe("Not saved: Front. It was changed on another device at the same time, so we don't know which version to save.");
});

it("saved from this device's copy: the count only when it isn't every photo", () => {
  expect(unaskedLine(0, 5)).toBeUndefined();
  expect(unaskedLine(5, 5)).toBe("Saved from this device's copy. We couldn't check for changes made on another device.");
  expect(unaskedLine(5, 8)).toBe("Saved from this device's copy. We couldn't check for changes made on another device. (5 photos)");
});

it("a photo without a name goes by its number", () => {
  expect(shortName({ name: "front.jpg" }, 0)).toBe("front");
  expect(shortName({ name: ".jpg" }, 2)).toBe("Photo 3");
});
