import { describe, expect, it } from "vitest";
import { latestCutout, latestVersion } from "./versions";

const img = (version_revisions: Record<string, number>) => ({ versions: Object.keys(version_revisions), version_revisions });

describe("latestVersion", () => {
  it("follows revisions, not list order", () => {
    expect(latestVersion(img({ nobg: 4, enhanced: 3 }))).toBe("nobg");
    expect(latestVersion(img({}))).toBeUndefined();
  });

  it("falls back to the last entry without revisions", () => {
    expect(latestVersion({ versions: ["nobg", "cropped"] })).toBe("cropped");
  });
});

describe("latestCutout", () => {
  it("includes touch-ups made after the background was removed", () => {
    expect(latestCutout(img({ nobg: 1, inpainted: 2, composed: 3 }))).toBe("inpainted");
  });

  it("ignores touch-ups made before it, and images that still have a background", () => {
    expect(latestCutout(img({ inpainted: 1, nobg: 2 }))).toBe("nobg");
    expect(latestCutout(img({ inpainted: 1 }))).toBeUndefined();
  });
});
