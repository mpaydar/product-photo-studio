import { expect, it } from "vitest";
import { capture } from "./pointer";

it("a pointer that can't be captured never stops the tap or stroke", () => {
  const seen: number[] = [];
  const fine = { setPointerCapture: (id: number) => void seen.push(id) } as unknown as Element;
  const refuses = { setPointerCapture: () => { throw new DOMException("No active pointer with the given id is found.", "NotFoundError"); } } as unknown as Element;
  capture(fine, 7);
  expect(seen).toEqual([7]);
  expect(() => capture(refuses, 8)).not.toThrow();
  expect(() => capture(null, 9)).not.toThrow();
});
