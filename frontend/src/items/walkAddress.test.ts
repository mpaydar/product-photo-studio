import { describe, expect, it } from "vitest";
import { closeBy, itemHash, itemRoute, walkHash } from "./walkLink";

describe("the walk lives in the address", () => {
  it("the item page and the walk, and a link's shot", () => {
    expect(itemRoute("/item/i1")).toEqual({ itemId: "i1", walkFrom: undefined });
    expect(itemRoute("/item/i1/walk")).toEqual({ itemId: "i1", walkFrom: "" });
    expect(itemRoute("/item/i1/walk?shot=underside")).toEqual({ itemId: "i1", walkFrom: "underside" });
    expect(itemRoute("/photo/p1")).toBeUndefined();
    expect(itemRoute("/item/")).toBeUndefined();
  });
  it("Take's address opens the walk at that shot; Close's address is the item page (no walk on a reload)", () => {
    expect(itemRoute(walkHash("i1", "lid-closed").slice(1))).toEqual({ itemId: "i1", walkFrom: "lid-closed" });
    expect(itemRoute(walkHash("i1").slice(1))).toEqual({ itemId: "i1", walkFrom: "" });
    expect(itemRoute(itemHash("i1").slice(1))?.walkFrom).toBeUndefined();
  });
  it("a shot with odd characters survives the round trip", () => {
    expect(itemRoute(walkHash("i1", "a b&c").slice(1))?.walkFrom).toBe("a b&c");
  });
  it("Close steps back from the address Take pushed (so Back then stays on the item), else replaces it", () => {
    expect(closeBy(true)).toBe("back");
    expect(closeBy(false)).toBe("replace");
  });
});
