import { expect, it } from "vitest";
import { ebaySizeLine } from "./EbaySizeTip";

it("names the photo's own size, and eBay's minimum when it's below", () => {
  expect(ebaySizeLine(3024)).toBe("eBay needs at least 500 px and recommends about 1600 px. This photo is 3024 px.");
  expect(ebaySizeLine(480)).toContain("This photo is 480 px, below eBay's minimum.");
});
