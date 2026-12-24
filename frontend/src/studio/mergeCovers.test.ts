import { describe, expect, it } from "vitest";
import { MAX_COVERS, type Cover } from "../editor/editState";
import { mergeCovers, sameCovers, strength } from "./mergeCovers";

const box = (x: number, y: number, w = 0.1, h = 0.05, more: Partial<Cover> = {}): Cover => ({ x, y, width: w, height: h, color: "#14161a", ...more });

describe("mergeCovers: what is hidden in either stays hidden", () => {
  it("keeps parts from both sides", () => {
    expect(mergeCovers([box(0.1, 0.1)], [box(0.5, 0.5)])).toEqual([box(0.1, 0.1), box(0.5, 0.5)]);
  });
  it("one side empty or missing: the other as it is", () => {
    expect(mergeCovers(undefined, [box(0.2, 0.2)])).toEqual([box(0.2, 0.2)]);
    expect(mergeCovers([box(0.2, 0.2)], [])).toEqual([box(0.2, 0.2)]);
    expect(mergeCovers(undefined, undefined)).toEqual([]);
  });
  it("the same box once, in the stronger style", () => {
    const mosaic = box(0.3, 0.3, 0.1, 0.05, { style: "mosaic", line: 0.02 });
    const solid = box(0.3, 0.3);
    expect(mergeCovers([mosaic], [solid])).toEqual([solid]);
    expect(mergeCovers([solid], [mosaic])).toEqual([solid]);
    const coarse = { ...mosaic, line: 0.04 };
    expect(mergeCovers([mosaic], [coarse])).toEqual([coarse]);
  });
  it("the same box within rounding is the same", () => {
    expect(mergeCovers([box(0.3, 0.3)], [box(0.30001, 0.3)])).toHaveLength(1);
  });
  it("a box inside a stronger one adds nothing; inside a weaker one it stays", () => {
    const big = box(0.1, 0.1, 0.5, 0.5);
    const small = box(0.2, 0.2, 0.05, 0.05);
    expect(mergeCovers([small], [big])).toEqual([big]);
    const weak = { ...big, style: "mosaic" as const, line: 0.01 };
    expect(mergeCovers([small], [weak])).toEqual([small, weak]);
  });
  it("overlapping boxes both stay: no area is lost", () => {
    expect(mergeCovers([box(0.1, 0.1, 0.2, 0.2)], [box(0.2, 0.2, 0.2, 0.2)])).toHaveLength(2);
  });
  it("too many to keep: undefined, never a silent cut", () => {
    const many = (y: number) => Array.from({ length: MAX_COVERS }, (_, i) => box(i / 40, y, 0.01, 0.01));
    expect(mergeCovers(many(0.1), many(0.5))).toBeUndefined();
    expect(mergeCovers(many(0.1), many(0.1))).toHaveLength(MAX_COVERS);
  });
  it("strength: solid over any mosaic", () => {
    expect(strength(box(0, 0))).toBeGreaterThan(strength(box(0, 0, 0.1, 0.1, { style: "mosaic", line: 0.4 })));
  });
  it("sameCovers ignores order", () => {
    expect(sameCovers([box(0.1, 0.1), box(0.5, 0.5)], [box(0.5, 0.5), box(0.1, 0.1)])).toBe(true);
    expect(sameCovers([box(0.1, 0.1)], [box(0.1, 0.1, 0.1, 0.05, { style: "mosaic", line: 0.02 })])).toBe(false);
    expect(sameCovers(undefined, [])).toBe(true);
  });
});
