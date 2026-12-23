/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyRicherDarks, darkStats, liftedBlacks, RICHER_TABLE } from "./richerDarks";

interface Vectors {
  table: number[];
  cases: { name: string; width: number; height: number; input: number[]; output: number[] }[];
  triggers: { name: string; input: number[]; fires: boolean }[];
}
const vectors: Vectors = JSON.parse(readFileSync(new URL("./richerDarks.vectors.json", import.meta.url), "utf8"));

// The vectors come from frontend/checks/richer_darks_ref.py, the reference the server render copies
describe("Richer darks", () => {
  it("has the reference table", () => {
    expect([...RICHER_TABLE]).toEqual(vectors.table);
  });

  it("only darkens or keeps the darks and never moves the ends", () => {
    expect(RICHER_TABLE[0]).toBe(0);
    expect(RICHER_TABLE[255]).toBe(255);
    for (let v = 1; v < 256; v++) expect(RICHER_TABLE[v]).toBeGreaterThanOrEqual(RICHER_TABLE[v - 1]);
    for (let v = 0; v < 128; v++) expect(RICHER_TABLE[v]).toBeLessThanOrEqual(v);
  });

  for (const c of vectors.cases) {
    it(`matches the reference pixel for pixel: ${c.name}`, () => {
      const data = Uint8ClampedArray.from(c.input);
      applyRicherDarks(data, c.width, c.height);
      expect([...data]).toEqual(c.output);
    });
  }

  it("never touches the background or alpha", () => {
    const none = vectors.cases.find((c) => c.name === "no item")!;
    const data = Uint8ClampedArray.from(none.input);
    applyRicherDarks(data, none.width, none.height);
    expect([...data]).toEqual(none.input);
  });

  for (const t of vectors.triggers) {
    it(`rule B: ${t.name}`, () => {
      expect(liftedBlacks(Uint8ClampedArray.from(t.input))).toBe(t.fires);
    });
  }

  it("measures solid item pixels only", () => {
    // Half solid dark grey, half see-through white: the white doesn't count
    const data = new Uint8ClampedArray(2000 * 4);
    for (let i = 0; i < 2000; i++) data.set(i < 1200 ? [60, 60, 60, 255] : [255, 255, 255, 100], i * 4);
    const stats = darkStats(data);
    expect(stats.count).toBe(1200);
    expect(stats.median).toBeCloseTo(60 / 255, 5);
    expect(liftedBlacks(data)).toBe(true);
  });
});
