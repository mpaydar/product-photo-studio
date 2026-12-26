import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/http";
import { edit, newEditState } from "../editor/editState";
import { alongOutline, autoBackdrop, bandInPhoto, cutoutChange, edgeBody, outlineLuminance, edgeCheckLine, edgeOffer, edgeEstimate, edgeMessage, edgeOutcome, edgeProblem, farFromOutline, refineEdge, SMALL_CHANGE, stretchBands, type EdgeCheck, type EdgeJob, type EdgeStroke } from "./edge";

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
  expect(edgeMessage({ job_id: "", state: "done", changed: 0.01, method: "refine" })).toEqual({ text: "A small change.", undo: true, grey: false });
  expect(edgeMessage({ job_id: "", state: "done", changed: 0.12, method: "quick" }).text).toBe("Quick refine used. Try again later for a finer edge.");
  expect(edgeMessage({ job_id: "", state: "done", changed: 0 })).toMatchObject({ undo: false, grey: true });
  expect(edgeMessage({ job_id: "", state: "undecided" }).text).toBe("This edge is hard to tell apart. Use Bring back or Erase here.");
});

it("calls it refined only from 2% of the band", () => {
  const text = (changed: number) => edgeMessage({ job_id: "", state: "done", changed, method: "refine" }).text;
  expect(SMALL_CHANGE).toBe(0.02);
  expect(text(0.0199)).toBe("A small change.");
  expect(text(0.02)).toBe("Edge refined.");
});

describe("a band far from the outline", () => {
  const far = (job: Partial<EdgeJob>) => edgeMessage({ job_id: "", state: "done", method: "refine", ...job }, true);
  it("points to the item's edge, never says refined, and keeps Undo for what was applied", () => {
    expect(far({ changed: 0.01 })).toEqual({ text: "That's away from the outline. Paint along the item's edge.", undo: true, grey: false });
    expect(far({ changed: 0.12 })).toEqual({ text: "That changed a spot away from the outline. Paint along the item's edge.", undo: true, grey: false });
    expect(far({ changed: 0.12, method: "quick" }).text).toBe("That changed a spot away from the outline. Paint along the item's edge.");
  });
  it("offers no Undo when nothing was applied", () => {
    const nothing = { text: "That's away from the outline. Paint along the item's edge.", undo: false, grey: true };
    expect(far({ changed: 0 })).toEqual(nothing);
    expect(far({ state: "undecided", changed: 0.6 })).toEqual(nothing);
  });
  it("still says when the refine failed", () => {
    expect(far({ state: "failed" }).text).toBe("The edge couldn't be refined. Please try again.");
  });
});

it("estimates from recent refines, starting at about 7 s", () => {
  expect(edgeEstimate([])).toBe(7);
  expect(edgeEstimate([5, 6, 7])).toBe(6);
});

describe("a finished refine", () => {
  const at = (revision: number) => edit(newEditState(revision), { source: { removeBackground: true, originalRevision: null, cutoutRevision: revision } });
  const done: EdgeJob = { job_id: "j", state: "done", revision: 9, base_revision: 5, changed: 0.1 };
  it("goes into the open editor when its cutout is still the one sent", () => {
    const out = edgeOutcome(done, 5, { open: at(5) });
    expect(out.kind === "apply" && out.state.source.cutoutRevision).toBe(9);
  });
  it("never overwrites a tap made meanwhile: the strokes go again on top", () => {
    expect(edgeOutcome(done, 5, { open: at(7) }).kind).toBe("again");
  });
  it("goes into the photo's saved edit after the seller left, unless it changed or is gone", () => {
    const out = edgeOutcome(done, 5, { saved: at(5) });
    expect(out.kind === "save" && out.state.source.cutoutRevision).toBe(9);
    expect(edgeOutcome(done, 5, { saved: at(6) }).kind).toBe("nothing");
    expect(edgeOutcome(done, 5, { saved: undefined }).kind).toBe("nothing");
  });
  it("changes nothing when undecided or unchanged", () => {
    expect(edgeOutcome({ job_id: "j", state: "undecided" }, 5, { open: at(5) }).kind).toBe("nothing");
    expect(edgeOutcome({ ...done, changed: 0 }, 5, { open: at(5) }).kind).toBe("nothing");
  });
});

describe("Check the edges", () => {
  const check = (luminance: number): EdgeCheck => ({ revision: 3, share: 0.3, check: true, stretches: [{ points: [[100, 50], [200, 50]], luminance }] });
  it("says dark on dark below 0.25, otherwise that the edge blends in", () => {
    expect(edgeCheckLine(check(0.1))).toBe("Dark edges on a dark surface can get cut off. Check the edges.");
    expect(edgeCheckLine(check(0.6))).toBe("Some edges blend into the background and can get cut off. Check the edges.");
  });
  it("paints each stretch as an M band, in fractions of the photo", () => {
    expect(stretchBands(check(0.1), { width: 400, height: 200 })).toEqual([{ size: "M", points: [[0.25, 0.25], [0.5, 0.25]] }]);
  });
});

describe("zooming to a stretch", () => {
  it("centres the box and fills about 60% of the stage, at most 4x", async () => {
    const { focusView } = await import("./zoom");
    // A 1000x1000 output at fit 0.5 on a 600x600 stage; a 100x100 box at the top left
    const v = focusView({ x: 0, y: 0, width: 100, height: 100 }, { width: 1000, height: 1000 }, { width: 600, height: 600 }, 0.5);
    expect(v.zoom).toBe(4);
    expect(v.x).toBeCloseTo(0.5 * 4 * (500 - 50));
    expect(focusView({ x: 0, y: 0, width: 1000, height: 1000 }, { width: 1000, height: 1000 }, { width: 600, height: 600 }, 0.5).zoom).toBe(1);
  });
});

describe("a stroke along the outline", () => {
  // A 100x100 cutout: the left half is the item
  const map = { width: 100, height: 100, alpha: new Uint8ClampedArray(100 * 100).map((_, i) => (i % 100 < 50 ? 255 : 0)) };
  it("runs down the edge", () => {
    expect(alongOutline([0.5, 0.1, 0.5, 0.5, 0.51, 0.9], map)).toBe(true);
  });
  it("cleans away from it, or crosses it once", () => {
    expect(alongOutline([0.9, 0.1, 0.9, 0.5, 0.9, 0.9], map)).toBe(false);
    expect(alongOutline([0.1, 0.5, 0.3, 0.5, 0.5, 0.5, 0.7, 0.5, 0.9, 0.5], map)).toBe(false);
  });
});

describe("how far a band is from the outline", () => {
  // A 200x200 cutout: the item is the square from 50 to 150
  const square = (inside: number, outside: number) => ({
    width: 200, height: 200,
    alpha: new Uint8ClampedArray(200 * 200).map((_, i) => (i % 200 >= 50 && i % 200 < 150 && i >= 50 * 200 && i < 150 * 200 ? inside : outside)),
  });
  const map = square(255, 0);
  const band = (size: EdgeStroke["size"], ...points: EdgeStroke["points"]): EdgeStroke => ({ size, points });
  it("is far in the empty margin and deep inside the item", () => {
    expect(farFromOutline([band("M", [0.2, 0.05], [0.8, 0.05])], map)).toBe(true);
    expect(farFromOutline([band("M", [0.5, 0.45], [0.5, 0.55])], map)).toBe(true);
    expect(farFromOutline([band("M", [0.05, 0.05])], map)).toBe(true);
  });
  it("is near along the edge, a little off it, or where a fast stroke crosses it between two points", () => {
    expect(farFromOutline([band("M", [0.25, 0.3], [0.25, 0.7])], map)).toBe(false);
    expect(farFromOutline([band("M", [0.23, 0.3], [0.23, 0.7])], map)).toBe(false);
    expect(farFromOutline([band("S", [0.05, 0.5], [0.5, 0.5])], map)).toBe(false);
  });
  it("reaches further with a wider band", () => {
    expect(farFromOutline([band("S", [0.215, 0.3], [0.215, 0.7])], map)).toBe(true);
    expect(farFromOutline([band("L", [0.215, 0.3], [0.215, 0.7])], map)).toBe(false);
  });
  it("is not far when any band sent with it is near", () => {
    expect(farFromOutline([band("M", [0.2, 0.05], [0.8, 0.05]), band("M", [0.25, 0.3], [0.25, 0.7])], map)).toBe(false);
  });
  it("measures from the solid item, not from a faint ghost of the background", () => {
    // The square, with a sheet at half strength kept across the top fifth
    const ghost = (alpha: number) => ({ ...map, alpha: map.alpha.map((a, i) => (i < 40 * 200 ? alpha : a)) });
    for (const alpha of [40, 128, 170]) expect(farFromOutline([band("M", [0.2, 0.18], [0.8, 0.18])], ghost(alpha))).toBe(true);
    expect(farFromOutline([band("M", [0.25, 0.3], [0.25, 0.7])], ghost(170))).toBe(false);
  });
  it("sees a cable 2 px thin in a 1600 px picture", () => {
    const cable = { width: 1600, height: 100, alpha: new Uint8ClampedArray(1600 * 100).map((_, i) => (i >= 50 * 1600 && i < 52 * 1600 ? 255 : 0)) };
    expect(farFromOutline([band("S", [0.2, 0.5], [0.8, 0.5])], cable)).toBe(false);
  });
  it("can't tell without an outline, or without a band", () => {
    expect(farFromOutline([band("M", [0.5, 0.05])], square(255, 255))).toBe(false);
    expect(farFromOutline([band("M", [0.5, 0.05])], square(0, 0))).toBe(false);
    expect(farFromOutline([], map)).toBe(false);
  });
});

describe("a band painted beside the photo", () => {
  // Half an M band is 24 px here: 0.015 of the width, 0.03 of the height
  const photo = { width: 1600, height: 800 };
  const inPhoto = (...points: [number, number][]) => bandInPhoto({ size: "M", points }, photo);
  it("is not sent at all when it's entirely in the frame's empty part", () => {
    expect(inPhoto([0.2, -0.1], [0.8, -0.1])).toEqual([]);
    expect(inPhoto([1.2, 0.5])).toEqual([]);
  });
  it("is sent as it is inside the photo", () => {
    expect(inPhoto([0.2, 0.1], [0.8, 0.1])).toEqual([{ size: "M", points: [[0.2, 0.1], [0.8, 0.1]] }]);
  });
  it("keeps to the photo's edge where it still touches it", () => {
    expect(inPhoto([0.2, -0.02], [0.21, -0.02])).toEqual([{ size: "M", points: [[0.2, 0], [0.21, 0]] }]);
  });
  it("leaves out only the part outside, without joining what's left along the photo's edge", () => {
    const parts = inPhoto([0.2, 0.2], [0.2, -0.5], [0.8, -0.5], [0.8, 0.2]);
    expect(parts).toHaveLength(2);
    expect(parts[0].points.every(([x, y]) => x === 0.2 && y >= 0)).toBe(true);
    expect(parts[1].points.every(([x, y]) => x === 0.8 && y >= 0)).toBe(true);
  });
  it("finds the photo between two points outside it (a straight Shift band)", () => {
    const [part] = inPhoto([-0.5, 0.5], [1.5, 0.5]);
    expect(part.points[0][0]).toBeCloseTo(0, 1);
    expect(part.points.at(-1)![0]).toBeCloseTo(1, 1);
  });
});

describe("what a refine changed", () => {
  const row = (...alpha: number[]) => ({ width: alpha.length, height: 1, alpha: new Uint8ClampedArray(alpha) });
  it("is the item's edge when solid pixels came or went", () => {
    expect(cutoutChange(row(255, 255, 255, 0), row(255, 255, 0, 0))).toBe("solid");
    expect(cutoutChange(row(255, 0, 0), row(255, 255, 0))).toBe("solid");
  });
  it("is a clean-up when only a ghost went", () => {
    expect(cutoutChange(row(255, 150, 140, 60), row(255, 0, 10, 0))).toBe("cleaned");
  });
  it("is faint when a ghost came", () => {
    expect(cutoutChange(row(255, 20, 0), row(255, 150, 0))).toBe("faint");
  });
  it("isn't known when the pictures don't match or nothing changed sides", () => {
    expect(cutoutChange(row(255, 0), row(255, 0, 0))).toBeUndefined();
    expect(cutoutChange(row(255, 60), row(255, 20))).toBeUndefined();
  });
  it("is said in the message, where it would have been called refined", () => {
    const say = (what: "solid" | "cleaned" | "faint" | undefined, changed = 0.1) => edgeMessage({ job_id: "", state: "done", changed, method: "refine" }, false, what);
    expect(say("cleaned")).toEqual({ text: "Cleaned up a faint edge.", undo: true, grey: false });
    expect(say("faint").text).toBe("A small change.");
    expect(say("solid").text).toBe("Edge refined.");
    expect(say(undefined).text).toBe("Edge refined.");
    expect(say("cleaned", 0.01).text).toBe("A small change.");
  });
});

describe("the backdrop for judging an edge", () => {
  it("is Dark only for a bright rim", () => {
    expect(autoBackdrop(0.8)).toBe("dark");
    expect(autoBackdrop(0.1)).toBe("light");
    expect(autoBackdrop(0.4)).toBe("light");
    expect(autoBackdrop(undefined)).toBe("light");
  });
  it("reads the rim's brightness from the item's own outline pixels", () => {
    // 10x10: a bright 4x4 item with a dark middle; the rim is all bright
    const alpha = new Uint8ClampedArray(100);
    const light = new Float32Array(100);
    for (let y = 3; y < 7; y++) for (let x = 3; x < 7; x++) { alpha[y * 10 + x] = 255; light[y * 10 + x] = 0.9; }
    light[44] = light[45] = light[54] = light[55] = 0;
    expect(outlineLuminance({ width: 10, height: 10, alpha, light })).toBeCloseTo(0.9);
  });
});

describe("the edge card (UX smart camera §9.3)", () => {
  const flagged = (...stretches: [number, boolean?][]): EdgeCheck => ({
    revision: 1, share: 0.3, check: true, stretches: stretches.map(([luminance, bright_inside]) => ({ points: [[0, 0]], luminance, bright_inside })),
  });
  const phone = { camera: true };
  it("offers a retake on paper for a dark stretch, and on a dark cloth for a very light one, on phones", () => {
    expect(edgeOffer(flagged([0.1]), phone)).toMatchObject({ retake: "Retake on paper", text: expect.stringContaining("sheet of paper") });
    expect(edgeOffer(flagged([0.9]), phone)).toMatchObject({ retake: "Retake on a dark cloth", text: expect.stringContaining("dark cloth") });
  });
  it("keeps the plain wording for a mid stretch, or both kinds at once", () => {
    expect(edgeOffer(flagged([0.5]), phone)).toEqual({ text: edgeCheckLine(flagged([0.5])) });
    expect(edgeOffer(flagged([0.1], [0.9]), phone).retake).toBeUndefined();
  });
  it("gives the computer a tip instead of a retake", () => {
    expect(edgeOffer(flagged([0.1]), { camera: false })).toEqual({ text: edgeCheckLine(flagged([0.1])), tip: "Tip: a retake on a contrasting surface fixes this best." });
  });
  it("never offers a retake on a screen, and shows the rim card only when the shot is known to be screen-on", () => {
    expect(edgeOffer(flagged([0.1, true]), phone)).toEqual({ text: edgeCheckLine(flagged([0.1])) });
    expect(edgeOffer(flagged([0.1, true]), { camera: true, screenOn: true })).toEqual({ text: "The dark rim blends into the bright screen.", rim: true });
    expect(edgeOffer(flagged([0.1]), { camera: true, screenOn: true }).retake).toBeUndefined();
    expect(edgeOffer(flagged([0.1, true]), { camera: true, screenOn: false }).retake).toBe("Retake on paper");
  });
});

describe("a refine that found too little free memory", () => {
  it("fails like any busy answer, so its strokes are kept", async () => {
    http.postJson.mockResolvedValue(answer({ state: "failed", error: "low_memory" }));
    await expect(refineEdge("img", edgeBody(5, [], { width: 1, height: 1 }), () => {}, noWait)).rejects.toMatchObject({ status: 503, code: "low_memory" });
  });
  it("any other failure is an answer, in our words when the server only names it", async () => {
    http.postJson.mockResolvedValue(answer({ state: "failed", error: "processing_failed" }));
    const job = await refineEdge("img", edgeBody(5, [], { width: 1, height: 1 }), () => {}, noWait);
    expect(edgeMessage(job).text).toBe("The edge couldn't be refined. Please try again.");
  });
  it("says that the strokes are kept", () => {
    expect(edgeProblem(new ApiError("x", 503, { code: "low_memory" }))).toEqual({ kept: true, text: "The app is busy right now. Please try again in a moment. Your strokes are kept." });
    expect(edgeProblem(new ApiError("x", 502))).toEqual({ kept: true, text: "The server couldn't refine it just now. Your strokes are kept." });
    expect(edgeProblem(new ApiError("Too long.", 422))).toEqual({ kept: false, text: "This stroke couldn't be used: Too long. Paint it again." });
  });
});
