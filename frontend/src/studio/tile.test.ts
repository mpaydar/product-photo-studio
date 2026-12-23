import { expect, it } from "vitest";
import { tileLabel } from "./tile";

it("reads a photo's tile name first, then its state, then the badge", () => {
  expect(tileLabel("laptop.jpg", "Ready to edit", true)).toBe("laptop.jpg, Ready to edit, Deeper blacks");
  expect(tileLabel("laptop.jpg", "Ready to edit", false)).toBe("laptop.jpg, Ready to edit");
});
