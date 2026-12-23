import { describe, expect, it } from "vitest";
import { ApiError } from "../lib/http";
import { canSendAgain, isGone, whyNot } from "./problems";

const offline = new ApiError("Can't reach the server. Is the backend running?", 0);

describe("what the seller is told when Items can't reach the server", () => {
  it("speaks of the connection, never of a backend", () => {
    for (const status of [0, 502, 504]) expect(whyNot(new ApiError("Can't reach the server. Is the backend running?", status))).toBe("Check your connection.");
  });
  it("keeps the server's own reason when it gave one", () => {
    expect(whyNot(new ApiError("That file is too large.", 413))).toBe("That file is too large.");
  });
  it("offers the same photo again only when that can help", () => {
    expect(canSendAgain(offline)).toBe(true);
    expect(canSendAgain(new ApiError("Busy.", 503))).toBe(true);
    expect(canSendAgain(new ApiError("Slow down.", 429))).toBe(true);
    expect(canSendAgain(new ApiError("That file is too large.", 413))).toBe(false);
    // The upload answered, and refused this file
    expect(canSendAgain(new Error("This photo couldn't be read."))).toBe(false);
  });
  it("calls an item gone only when the server says so", () => {
    expect(isGone(new ApiError("Not found.", 404))).toBe(true);
    expect(isGone(offline)).toBe(false);
    expect(isGone(new ApiError("Error", 500))).toBe(false);
  });
});
