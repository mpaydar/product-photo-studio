import { beforeEach, expect, it, vi } from "vitest";
import { newEditState } from "../editor/editState";
import { ApiError } from "../lib/http";

const drawnHere = vi.hoisted(() => vi.fn());
const server = vi.hoisted(() => ({ renderOnServer: vi.fn(), photoUrl: () => "url" }));
vi.mock("./server", () => server);
vi.mock("./photos", () => ({ usePhotos: () => ({}) }));
vi.mock("./pictures", () => ({ loadPicture: async () => ({ width: 10, height: 10 }) }));
vi.mock("../collage/SaveCollageSheet", () => ({ readRules: vi.fn() }));
vi.mock("../collage/RuleBox", () => ({ RuleBox: () => null }));
vi.mock("./hiddenElsewhere", () => ({ hiddenElsewhere: vi.fn() }));
vi.mock("./saveAll", () => ({ unaskedLine: "" }));
vi.mock("../editor/render", () => ({ exportSideLimit: () => 100, exportFile: drawnHere }));
const { makeFile } = await import("./SaveSheet");

const large = { width: 9000, height: 9000 };
beforeEach(() => {
  drawnHere.mockReset().mockResolvedValue(new Blob(["x"], { type: "image/jpeg" }));
  server.renderOnServer.mockReset();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }));
});

it("retaken on another device: the server's refusal is never answered with a drawing from here", async () => {
  server.renderOnServer.mockRejectedValue(new ApiError("This photo was retaken. Load it again.", 409, { code: "picture_changed" }));
  await expect(makeFile(newEditState(), "i", "mug", "jpg", large, 0)).rejects.toMatchObject({ code: "picture_changed" });
  expect(drawnHere).not.toHaveBeenCalled();
  expect(server.renderOnServer.mock.calls[0].at(-1)).toBe(0); // The number of the picture on the screen
});
it("any other failure there: a smaller file is made here, as before", async () => {
  server.renderOnServer.mockRejectedValue(new ApiError("Too large", 413));
  expect((await makeFile(newEditState(), "i", "mug", "jpg", large)).reduced).toBe(true);
  expect(drawnHere).toHaveBeenCalledOnce();
});
