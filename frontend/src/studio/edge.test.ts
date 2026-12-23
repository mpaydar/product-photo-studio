import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../lib/http";
import { edgeBody, edgeEstimate, edgeMessage, refineEdge, type EdgeJob } from "./edge";

const http = vi.hoisted(() => ({ postJson: vi.fn(), request: vi.fn() }));
vi.mock("../lib/http", async (actual) => ({ ...(await actual<typeof import("../lib/http")>()), ...http }));

const answer = (job: Partial<EdgeJob>) => ({ json: async () => ({ job_id: "j1", ...job }) });
const noWait = () => Promise.resolve();

beforeEach(() => {
  http.postJson.mockReset();
  http.request.mockReset();
});

it("sends cutout pixels and the band width at 1600", () => {
  expect(edgeBody(4, [{ points: [[0.5, 0.25], [0.75, 0.5]], size: "M" }], { width: 2000, height: 1000 })).toEqual({
    revision: 4, strokes: [{ points: [[1000, 250], [1500, 500]], width: 48 }],
  });
});

it("follows the job until it is done", async () => {
  http.postJson.mockResolvedValue(answer({ state: "queued", ahead: 1 }));
  http.request.mockResolvedValueOnce(answer({ state: "running" })).mockResolvedValueOnce(answer({ state: "done", revision: 6, base_revision: 5, changed: 0.1, method: "refine" }));
  const seen: string[] = [];
  const job = await refineEdge("img", edgeBody(5, [], { width: 1, height: 1 }), (j) => seen.push(j.state), noWait);
  expect(seen).toEqual(["queued", "running", "done"]);
  expect(job.revision).toBe(6);
  expect(http.request).toHaveBeenCalledWith("/api/images/img/edge/j1");
});

it("sends again once when the server restarted and lost the job", async () => {
  http.postJson.mockResolvedValue(answer({ state: "queued" }));
  http.request.mockRejectedValueOnce(new ApiError("gone", 404, { code: "edge_job_expired" })).mockResolvedValueOnce(answer({ state: "done", changed: 0.1 }));
  const job = await refineEdge("img", edgeBody(5, [], { width: 1, height: 1 }), () => {}, noWait);
  expect(http.postJson).toHaveBeenCalledTimes(2);
  expect(job.state).toBe("done");
});

it("says what happened, honestly", () => {
  expect(edgeMessage({ job_id: "", state: "done", changed: 0.12, method: "refine" })).toEqual({ text: "Edge refined.", undo: true, grey: false });
  expect(edgeMessage({ job_id: "", state: "done", changed: 0.01, method: "refine" }).text).toBe("Edge refined: a small change.");
  expect(edgeMessage({ job_id: "", state: "done", changed: 0.12, method: "quick" }).text).toBe("Quick refine used. Try again later for a finer edge.");
  expect(edgeMessage({ job_id: "", state: "done", changed: 0 })).toMatchObject({ undo: false, grey: true });
  expect(edgeMessage({ job_id: "", state: "undecided" }).text).toBe("This edge is hard to tell apart. Use Bring back or Erase here.");
});

it("estimates from recent refines, starting at about 7 s", () => {
  expect(edgeEstimate([])).toBe(7);
  expect(edgeEstimate([5, 6, 7])).toBe(6);
});
