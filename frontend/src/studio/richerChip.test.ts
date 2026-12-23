import { describe, expect, it } from "vitest";
import { withCutout } from "../editor/editState";
import { startState } from "./edits";
import { richerChip } from "./ToolPanel";

describe("the Richer darks chip before the cutout", () => {
  const before = startState();
  it("shows, not ready yet, while the cutout is coming, so an early tap is never silently lost", () => {
    expect(richerChip(before, true)).toBe("waiting");
  });
  it("isn't shown when no cutout is coming (kept background, or the cutout failed)", () => {
    expect(richerChip(before, false)).toBe("hidden");
  });
  it("works once the cutout is in", () => {
    const after = withCutout(before, 3);
    expect(richerChip(after, false)).toBe("off");
    expect(richerChip({ ...after, adjust: { ...after.adjust, richerDarks: true } }, false)).toBe("on");
  });
});
