import { describe, expect, it } from "vitest";
import { moveTo, movedLine, number, slotAt } from "./arrange";

describe("arranging a folder's photos", () => {
  it("moves one photo, the rest keep their order", () => {
    expect(moveTo(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveTo(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], 1, 9)).toEqual(["a", "c", "d", "b"]);
    expect(moveTo(["a", "b"], 1, 1)).toEqual(["a", "b"]);
    expect(moveTo(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });
  it("numbers as the saved files are", () => {
    expect([0, 8, 23].map(number)).toEqual(["01", "09", "24"]);
  });
  it("lands on the nearest tile", () => {
    const tiles = [0, 1, 2, 3].map((i) => ({ left: (i % 2) * 100, top: Math.floor(i / 2) * 100, width: 90, height: 90 }));
    expect(slotAt(140, 40, tiles)).toBe(1);
    expect(slotAt(30, 160, tiles)).toBe(2);
    expect(slotAt(500, 500, tiles)).toBe(3);
  });
  it("says where it went", () => {
    expect(movedLine(0, 5)).toBe("Moved to 1 of 5, the main photo.");
    expect(movedLine(3, 5)).toBe("Moved to 4 of 5.");
  });
});
