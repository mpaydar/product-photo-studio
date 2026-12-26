import { afterEach, describe, expect, it, vi } from "vitest";
import { newEditState } from "../editor/editState";
import { change, endGroup, startHistory, undo } from "../lib/history";
import { ApiError } from "../lib/http";
import { boxNote, boxProblem, changedMeanwhile, knownReason, newestVersion, noteKey, noteNow, overAnyTool, readBoxes, sendBox, withBoxResult } from "./itemBoxServer";

const box = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
const answer = { "7": null, "8": { box, touches: ["left"], empty: false }, "9": { box, touches: [], empty: true },
  "11": { box, touches: ["left"], cut: ["left"], left_out: true, empty: false }, "12": { box, touches: [], cut: [], left_out: true, empty: false } };

describe("each cutout version's box", () => {
  it("is read by version; the whole photo is null, not unknown", () => {
    const boxes = readBoxes(answer)!;
    expect(boxes[8]).toEqual({ box, cut: false, leftOut: false, empty: false, failed: false });
    expect(boxes[11]).toEqual({ box, cut: true, leftOut: true, empty: false, failed: false });
    expect(boxes[7]).toBeNull();
    expect(boxes[10]).toBeUndefined();
  });
  it("an older server sends none, so nothing about boxes is offered", () => {
    expect(readBoxes(undefined)).toBeUndefined();
    expect(readBoxes("x")).toBeUndefined();
  });
  it("a broken box counts as the whole photo", () => {
    expect(readBoxes({ "8": { box: { x: 3 }, touches: [] } })![8]).toBeNull();
  });
});

it("what to say about a version", () => {
  const boxes = readBoxes(answer)!;
  expect(boxNote(boxes[7])).toBeUndefined();
  expect(boxNote(boxes[8]), "only reaching the box is no news: it stays whole").toBeUndefined();
  expect(boxNote(boxes[11]), "a cut comes before something left out").toBe("cut");
  expect(boxNote(boxes[12])).toBe("left-out");
  expect(boxNote(boxes[9])).toBe("nothing");
  expect(boxNote(undefined)).toBeUndefined();
});

it("a closed message stays closed after a tap, which makes a new version with the same box", () => {
  const boxes = readBoxes({ "8": { box, cut: ["left"] }, "9": { box, cut: ["left"] }, "10": { box: { ...box, w: 0.6 }, cut: ["left"] }, "11": { box, left_out: true }, "12": null })!;
  expect(noteKey(boxes[9])).toBe(noteKey(boxes[8]));
  expect(noteKey(boxes[10]), "another box").not.toBe(noteKey(boxes[8]));
  expect(noteKey(boxes[11]), "other news").not.toBe(noteKey(boxes[8]));
  expect(noteKey(boxes[12])).toBeUndefined();
});

describe("a moved box in the edit", () => {
  const stroke = { mode: "restore" as const, size: 0.1, points: [0, 0, 1, 1] };
  const start = { ...newEditState(7), brush: [stroke], source: { removeBackground: true, originalRevision: null, cutoutRevision: 7 } };
  it("takes the new cutout and keeps the seller's strokes and background", () => {
    const next = withBoxResult(start, 7, 8)!;
    expect(next.source.cutoutRevision).toBe(8);
    expect(next.brush).toEqual([stroke]);
    expect(next.background).toEqual(start.background);
  });
  it("one Undo takes back one move, box and cutout together", () => {
    const h = endGroup(change(startHistory(start), withBoxResult(start, 7, 8)!, "box-1"));
    expect(undo(h).present.source.cutoutRevision).toBe(7);
  });
  it("is left alone when another cutout came in between", () => {
    expect(withBoxResult({ ...start, source: { ...start.source, cutoutRevision: 9 } }, 7, 8)).toBeUndefined();
  });
});

describe("sending", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("puts the box and the version on the screen; the whole photo is null", async () => {
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response(JSON.stringify({ revision: 8, cutout_boxes: answer }), { status: 200 });
    });
    expect(await sendBox("a", box, 7, 11)).toEqual({ revision: 8, boxes: readBoxes(answer) });
    await sendBox("a", null, 8, 12);
    expect(calls.map(([url, init]) => [init.method, url, JSON.parse(init.body as string)])).toEqual([
      ["PUT", "/api/images/a/box", { box, revision: 7, newest_revision: 11 }],
      ["PUT", "/api/images/a/box", { box: null, revision: 8, newest_revision: 12 }],
    ]);
  });
});

describe("a box that couldn't be used", () => {
  const failed = { box, touches: [], cut: [], left_out: false, empty: false, error: { code: "box_failed", message: "x" } };
  it("is told, with the box that was wanted, so it can be sent again", () => {
    const boxes = readBoxes({ "8": failed, "9": { ...failed, error: null } })!;
    expect(boxes[8]).toMatchObject({ box, failed: true });
    expect(boxNote(boxes[8])).toBe("failed");
    expect(boxNote(boxes[9])).toBeUndefined();
  });
});

describe("the cutout was changed somewhere else", () => {
  it("the newest version known: from the server's list, or one just made here", () => {
    expect(newestVersion(readBoxes(answer), 8)).toBe(12);
    expect(newestVersion(readBoxes(answer), 8, 14), "a tap's version, not in the list yet, then Undo").toBe(14);
    expect(newestVersion(undefined, 8)).toBe(8);
  });
  it("only the server's word for it loads the newest one; a retake needs the page again", () => {
    const refused = (code: string, status = 409) => new ApiError("The server's words.", status, { code });
    expect(changedMeanwhile(refused("cutout_changed"))).toBe(true);
    expect(changedMeanwhile(refused("picture_changed"))).toBe(false);
    expect(changedMeanwhile(new Error("x"))).toBe(false);
    expect(boxProblem(refused("cutout_changed"))).toBe("This cutout was changed somewhere else, so you see the newest one now. Your change isn't in it yet. Please try again.");
    expect(boxProblem(refused("picture_changed"))).toBe("This photo was retaken somewhere else. Reload the page to see the new one.");
    expect(boxProblem(refused("invalid_box", 422))).toBe("The server's words.");
    expect(boxProblem("x")).toBe("The box couldn't be changed. Try again.");
  });
});

describe("a server that is short of memory", () => {
  it("says to try again in a moment, not the server's own words", () => {
    expect(boxProblem(new ApiError("Not enough memory.", 503, { code: "low_memory", retryAfterMs: 60_000 }))).toBe("The app is busy right now. Please try again in a moment.");
  });
});

describe("what is said, and where", () => {
  const box8 = readBoxes(answer)![8]!;
  const failed = { ...box8, failed: true };
  it("a box that couldn't be sent: at once when Fix cutout was left, in its panel while it's open", () => {
    expect(noteNow({ active: false, choosing: true, problem: { box }, result: box8 })).toBe("failed");
    expect(noteNow({ active: true, choosing: true, problem: { box }, result: box8 })).toBeUndefined();
  });
  it("taking the box away failed: the box is still used, so it says that instead", () => {
    expect(noteNow({ active: false, choosing: true, problem: { box: null }, result: box8 })).toBe("not-removed");
  });
  it("a closed message stays closed, but not for a new problem", () => {
    expect(noteNow({ active: false, choosing: false, result: failed, closed: noteKey(failed) })).toBeUndefined();
    expect(noteNow({ active: false, choosing: false, sent: box, result: failed })).toBe("failed");
    expect(noteNow({ active: false, choosing: true, problem: { box }, result: failed, closed: noteKey(failed) })).toBe("failed");
  });
  it("nothing about the last box while a new one is chosen", () => {
    expect(noteNow({ active: true, choosing: true, result: failed })).toBeUndefined();
  });
  it("a box the seller sent, also when it failed later with a tap's version: the server may round it", () => {
    expect(noteNow({ active: false, choosing: false, sent: { ...box, x: box.x + 0.0004 }, result: failed })).toBe("failed");
  });
  it("a box the server had by itself, such as the camera's: said as not used, not as the seller's failure", () => {
    expect(noteNow({ active: false, choosing: false, result: failed })).toBe("not-used");
    expect(noteNow({ active: true, choosing: false, sent: { ...box, w: 0.2 }, result: failed })).toBe("not-used");
  });
  it("only what the seller just did and failed is said over any tool; the rest waits, so it's in nobody's way", () => {
    expect((["failed", "not-removed", "not-used", "nothing", "cut", "left-out"] as const).filter(overAnyTool)).toEqual(["failed", "not-removed"]);
  });
  it("a reason the seller can act on is said in its own words, any other in ours", () => {
    const err = (code: string, status = 409) => new ApiError("The server's words.", status, { code });
    expect(knownReason(err("low_memory", 503))).toBe("The app is busy right now. Please try again in a moment.");
    expect(knownReason(err("picture_changed"))).toBe("This photo was retaken somewhere else. Reload the page to see the new one.");
    expect(knownReason(err("cutout_changed"))).toContain("changed somewhere else");
    expect(knownReason(err("internal", 500))).toBeUndefined();
    expect(knownReason("x")).toBeUndefined();
  });
});

describe("the whole photo was wanted, and the server couldn't do it", () => {
  const wanted = { box: null, touches: [], cut: [], left_out: false, empty: false, error: { code: "box_failed", message: "x" } };
  const result = readBoxes({ "13": wanted })![13];
  it("isn't read as a photo without a box", () => {
    expect(result).toMatchObject({ box: null, failed: true });
    expect(noteKey(result)).toBeDefined();
  });
  it("the seller's own is said at once, one from before only where it doesn't get in the way", () => {
    expect(noteNow({ active: false, choosing: false, sent: null, result })).toBe("not-removed");
    expect(noteNow({ active: false, choosing: false, result })).toBe("still-there");
    expect(noteNow({ active: false, choosing: false, sent: box, result })).toBe("still-there");
    expect(overAnyTool("still-there")).toBe(false);
  });
});
