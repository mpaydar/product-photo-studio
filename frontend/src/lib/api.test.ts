import { afterEach, describe, expect, it, vi } from "vitest";
import { exportImage, getImageUrl, removeBg } from "./api";
import { ApiError, errorMessage, parseRetryAfter, request } from "./http";

afterEach(() => vi.unstubAllGlobals());

const respond = (status: number, body: string) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

describe("getImageUrl", () => {
  it("builds a valid URL for an unedited image", () => {
    // Regression: Touch Up requested /api/images/a&_t=0
    expect(getImageUrl({ image_id: "a" })).toBe("/api/images/a");
  });

  it("changes when a version is saved again", () => {
    expect(getImageUrl({ image_id: "a", version_revisions: { nobg: 7 } }, "nobg")).toBe("/api/images/a?version=nobg&rev=7");
  });
});

describe("failed requests", () => {
  it("throws with the server's message", async () => {
    respond(500, JSON.stringify({ detail: "model crashed" }));
    await expect(removeBg("a", "m", null)).rejects.toThrow("model crashed");
  });

  it("does not return an error body as an exported image", async () => {
    respond(404, JSON.stringify({ detail: "Image not found" }));
    await expect(exportImage("a", "png", 95, null)).rejects.toBeInstanceOf(ApiError);
  });

  it("handles non-JSON errors and an unreachable server", async () => {
    respond(500, "Internal Server Error");
    await expect(removeBg("a", "m", null)).rejects.toThrow("error 500");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(removeBg("a", "m", null)).rejects.toThrow("Can't reach the server");
  });
});

describe("error details", () => {
  it("keeps the server's code and waiting time", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      Response.json({ error: { code: "overloaded", message: "Busy" } }, { status: 503, headers: { "Retry-After": "20" } }),
    ));
    await expect(request("/x")).rejects.toMatchObject({ status: 503, code: "overloaded", retryAfterMs: 20_000 });
  });

  it("reads Retry-After dates and ignores nonsense", () => {
    const now = Date.parse("2026-12-21T10:00:00Z");
    expect(parseRetryAfter("Mon, 21 Dec 2026 10:00:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });
});

describe("errorMessage", () => {
  it("reads the structured format and hides validation details", () => {
    expect(errorMessage(413, { error: { code: "file_too_large", message: "Max 25 MB" } })).toBe("Max 25 MB");
    expect(errorMessage(422, { detail: [{ loc: ["body"], msg: "int" }] })).toContain("error 422");
  });
});
