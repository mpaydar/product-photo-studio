import { expect, it } from "vitest";
import { ApiError } from "../lib/http";
import { noteFor } from "./useTaps";

it("an area chosen on a cutout that has changed since: says to tap again, not to load the photo again", () => {
  const changed = new ApiError("This photo's cutout was changed somewhere else. Load it again.", 409, { code: "cutout_changed" });
  expect(noteFor(changed)).toEqual({ kind: "problem", message: "The cutout has changed since you tapped. Please tap again." });
  expect(noteFor(new ApiError("Other words.", 409, { code: "x" }))).toEqual({ kind: "problem", message: "Other words." });
});
