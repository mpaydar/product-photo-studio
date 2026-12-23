import { describe, expect, it } from "vitest";
import { extraNote, PER_LISTING } from "./saveAll";

describe("photos per listing", () => {
  it("Facebook keeps 7, eBay 24", () => {
    expect(PER_LISTING).toEqual({ facebook: 7, ebay: 24 });
  });
  it("says where the rest went, once", () => {
    const item = (extra: number) => ({ folder: "01-x", label: "x", files: [], extra: Array.from({ length: extra }, () => new File([], "a.jpg")) });
    expect(extraNote({ items: [item(0)] }, "facebook")).toBeUndefined();
    expect(extraNote({ items: [item(0), item(2)] }, "facebook")).toBe("Facebook: first 7 photos. The rest are in \u2018extra\u2019.");
  });
});
