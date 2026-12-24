import { expect, it, vi } from "vitest";

// The stores it uses listen to the window and keep things in storage
vi.stubGlobal("window", { addEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { retakeBlocked, retakeText } = await import("./retake");

it("says why a retake has to wait, before asking for a photo", () => {
  expect(retakeBlocked("removing", "id")).toBe("Wait until this photo's background is removed, then retake.");
  expect(retakeBlocked("waiting", "id")).toBe("Wait until this photo's background is removed, then retake.");
  expect(retakeBlocked("uploading", undefined)).toBe("Wait until this photo is uploaded, then retake.");
  expect(retakeBlocked("ready", "id")).toBeUndefined();
});

it("uses UX's words", () => {
  const done = { kind: "done" as const, coversDropped: 0, collages: [], collageCovers: 0, queued: true };
  expect(retakeText(done, true).strong).toBe("New photo in. Its look comes back once the background is removed.");
  expect(retakeText(done)).toEqual({ strong: "New photo in. Its look is kept.", text: undefined });
  expect(retakeText({ ...done, collages: ["a"] }).text).toBe("It's also updated in 1 collage.");
  expect(retakeText({ ...done, coversDropped: 2 })).toEqual({ strong: "New photo in. Your 2 hidden parts are showing again because the photo changed. Check them for private details.", text: undefined });
  expect(retakeText({ ...done, coversDropped: 1 })).toEqual({ strong: "New photo in. Your hidden part is showing again because the photo changed. Check it for private details.", text: undefined });
  expect(retakeText({ ...done, collages: ["a", "b"], collageCovers: 1 }).text).toBe("It's also updated in 2 collages. Parts you hid aren't hidden on the new photo. Check them before saving.");
  expect(retakeText({ kind: "undone" }).text).toBe("Earlier photo back, with its edits.");
});
