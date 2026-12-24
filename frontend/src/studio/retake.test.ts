import { expect, it, vi } from "vitest";

// The stores it uses listen to the window and keep things in storage
vi.stubGlobal("window", { addEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { retakeBlocked, retakeText, undoTarget } = await import("./retake");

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
  expect(retakeText({ ...done, coversDropped: 2 })).toEqual({ strong: "New photo in. Your 2 covers were removed because the photo changed.", text: "Check it for private details again." });
  expect(retakeText({ ...done, coversDropped: 1 }).strong).toBe("New photo in. Your cover was removed because the photo changed.");
  expect(retakeText({ ...done, collages: ["a", "b"], collageCovers: 1 }).text).toBe("It's also updated in 2 collages. Covers there were removed too; check them before saving.");
  expect(retakeText({ kind: "undone" }).text).toBe("Earlier photo back, with its edits.");
});

it("Undo just after a retake undoes the retake, never the serials hidden on the new photo (the tester's case)", () => {
  // The new photo's serials hidden by themselves are its start: no step of their own
  expect(undoTarget(0, 2_000, 1_000)).toBe("retake");
  // The seller edited after the retake: Undo takes that step first
  expect(undoTarget(1, 2_000, 1_000)).toBe("step");
  // The retake can no longer be undone: nothing
  expect(undoTarget(0, 500, 1_000)).toBe("none");
  expect(undoTarget(0, undefined, 1_000)).toBe("none");
});
