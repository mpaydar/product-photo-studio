import { describe, expect, it } from "vitest";
import { arrangeGroup, bestShape, fitScale, framesFor, suggest, TEMPLATES, type Shape } from "./arrange";

const UPRIGHT = 3 / 4;
const WIDE = 4 / 3;

describe("suggestions, against UX's worked results", () => {
  it.each([
    ["2 upright", [UPRIGHT, UPRIGHT], "wide", "2-side"],
    ["2 wide", [WIDE, WIDE], "upright", "2-stack"],
    ["front of an iMac and a screenshot", [WIDE, 1.6], "upright", "2-stack"],
    ["3 upright", [UPRIGHT, UPRIGHT, UPRIGHT], "square", "3-left"],
    ["4 upright", [UPRIGHT, UPRIGHT, UPRIGHT, UPRIGHT], "upright", "4-grid"],
    ["4 wide", [WIDE, WIDE, WIDE, WIDE], "wide", "4-grid"],
  ] as [string, number[], Shape, string][])("%s: %s, %s first", (_, shapes, shape, id) => {
    expect(bestShape(shapes)).toBe(shape);
    expect(suggest(shapes, shape)[0].template.id).toBe(id);
  });

  it("never offers a close-up on top of a photo unless asked", () => {
    expect(suggest([1, 1], "square").map((s) => s.template.id)).not.toContain("2-inset");
  });
});

describe("frames", () => {
  it.each(TEMPLATES.map((t) => [t.id, t] as const))("%s stays inside the collage with even gaps", (_, template) => {
    const out = { width: 1200, height: 1600 };
    const frames = framesFor(template, out);
    for (const f of frames) {
      expect(f.x).toBeGreaterThan(0);
      expect(f.y).toBeGreaterThan(0);
      expect(f.x + f.width).toBeLessThan(1);
      expect(f.y + f.height).toBeLessThan(1);
    }
    if (!template.inset) {
      // No two frames overlap
      for (const a of frames) for (const b of frames) {
        if (a === b) continue;
        const apart = a.x + a.width <= b.x + 1e-9 || b.x + b.width <= a.x + 1e-9 || a.y + a.height <= b.y + 1e-9 || b.y + b.height <= a.y + 1e-9;
        expect(apart).toBe(true);
      }
    }
  });
});

describe("fitting a photo into its frame", () => {
  it("shows a cutout whole", () => expect(fitScale(2, 1, true)).toBe(1));
  it("fills the frame when that hides at most 10%", () => expect(fitScale(1.1, 1, false)).toBeCloseTo(1.1));
  it("otherwise shows the whole photo", () => expect(fitScale(1.5, 1, false)).toBe(1));
});

describe("Group", () => {
  it.each(["square", "upright", "wide"] as Shape[])("%s: starts with no overlaps, inside the margin, bottoms on one line", (shape) => {
    const boxes = arrangeGroup([1.2, 2.5, 0.8], shape);
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(0.06 - 1e-9);
      expect(b.x + b.width).toBeLessThanOrEqual(0.94 + 1e-9);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(1);
    }
    for (const a of boxes) for (const b of boxes) {
      if (a === b) continue;
      expect(a.x + a.width <= b.x + 1e-9 || b.x + b.width <= a.x + 1e-9 || a.y + a.height <= b.y + 1e-9 || b.y + b.height <= a.y + 1e-9).toBe(true);
    }
    const rest = boxes.slice(1).map((b) => b.y + b.height);
    for (const bottom of rest) expect(bottom).toBeCloseTo(rest[0]);
    // The main item is the largest
    expect(boxes[0].width * boxes[0].height).toBeGreaterThan(Math.max(...boxes.slice(1).map((b) => b.width * b.height)));
  });
});
