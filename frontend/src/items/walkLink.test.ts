import { describe, expect, it, vi } from "vitest";

vi.mock("../studio/server", () => ({ photoUrl: () => "" }));
vi.mock("./api", () => ({}));
const { followWalkLink } = await import("./ItemScreen");

describe("the item's walk link, followed with the item page open", () => {
  it("opens the walk at the linked shot without a reload", () => {
    expect(followWalkLink(undefined, "wear", undefined)).toEqual({ seen: "wear", walk: { start: "wear" } });
  });
  it("opens it from the first missing shot when the link names none", () => {
    expect(followWalkLink(undefined, "", undefined)).toEqual({ seen: "", walk: { start: undefined } });
  });
  it("moves an open walk to a newly linked shot", () => {
    expect(followWalkLink("front", "wear", { start: "front" }).walk).toEqual({ start: "wear" });
  });
  it("keeps the seller's walk when nothing new was linked", () => {
    const walk = { start: "back" };
    expect(followWalkLink("wear", "wear", walk).walk).toBe(walk);
    expect(followWalkLink("wear", "wear", undefined).walk).toBeUndefined();
  });
  it("going back to the plain item page closes nothing by itself", () => {
    const walk = { start: "wear" };
    expect(followWalkLink("wear", undefined, walk)).toEqual({ seen: undefined, walk });
  });
});
