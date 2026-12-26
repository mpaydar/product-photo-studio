import { afterEach, expect, it, vi } from "vitest";
import { newEditState } from "../editor/editState";
import { putEdit } from "./server";

const answers = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })));
afterEach(() => vi.unstubAllGlobals());

it("reads a saved edit's revision, and what the server corrected with the revision that counts then", async () => {
  answers({ revision: 7 });
  expect(await putEdit("a", newEditState(1), 6)).toBe(7);
  answers({ revision: 7, cutout_corrected: { cutoutRevision: 4, revision: 8 } });
  expect(await putEdit("a", newEditState(1), 6)).toEqual({ revision: 8, source: { cutoutRevision: 4 } });
  answers({ revision: 7, cutout_corrected: { cutoutRevision: null, originalRevision: null, revision: 8 } });
  expect(await putEdit("a", newEditState(1), 6)).toEqual({ revision: 8, source: { cutoutRevision: null, originalRevision: null } });
});
