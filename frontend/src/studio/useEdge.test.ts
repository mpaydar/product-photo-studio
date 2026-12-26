import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newEditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { EDGE_PAUSE_MS } from "./edge";
import { useEdge } from "./useEdge";

const http = vi.hoisted(() => ({ postJson: vi.fn(), request: vi.fn() }));
vi.mock("../lib/http", async (actual) => ({ ...(await actual<typeof import("../lib/http")>()), ...http }));
vi.mock("./pictures", () => ({ PREVIEW_SIDE: 1600, loadPicture: () => Promise.reject(new Error("no pictures here")) }));
const cut = newEditState();
cut.source.cutoutRevision = 5;
vi.mock("./edits", () => ({ EditSaver: class {}, loadLocalEdit: () => cut }));
// The hook alone, without a page: one render, its effects run at once, and their cleanups are leaving the editor
const leave = vi.hoisted(() => [] as (() => void)[]);
vi.mock("react", async (actual) => ({
  ...(await actual<typeof import("react")>()),
  useState: (first: unknown) => [first, () => {}],
  useRef: (first: unknown) => ({ current: first }),
  useEffect: (effect: () => (() => void) | void) => {
    const cleanup = effect();
    if (cleanup) leave.push(cleanup);
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  leave.length = 0;
  http.postJson.mockReset();
});
afterEach(() => vi.useRealTimers());

it("strokes kept after leaving the editor offline are tried again every 15 s, not without a pause", async () => {
  // Offline fails at once. The sixth try never ends, so trying without a pause fails here rather than hanging
  http.postJson.mockImplementation(() => (http.postJson.mock.calls.length > 5 ? new Promise(() => {}) : Promise.reject(new ApiError("Can't reach the server.", 0))));
  const edge = useEdge({ photoKey: "k", imageId: "img", state: cut, photo: { width: 1000, height: 1000 }, onEdit: () => {}, onEnd: () => {}, autoBackdrop: "light" });
  edge.addBand([[0.4, 0.5], [0.6, 0.5]]);
  leave.forEach((f) => f());
  await vi.advanceTimersByTimeAsync(EDGE_PAUSE_MS);
  expect(http.postJson).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(15_000);
  expect(http.postJson).toHaveBeenCalledTimes(2);

  // Back online: sent once more, then done
  http.postJson.mockResolvedValue({ json: async () => ({ job_id: "j", state: "undecided" }) });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(http.postJson).toHaveBeenCalledTimes(3);
  expect(http.postJson.mock.calls[2][1]).toEqual(http.postJson.mock.calls[0][1]);
});
