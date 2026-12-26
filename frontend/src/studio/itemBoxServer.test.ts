import { afterEach, describe, expect, it, vi } from "vitest";
import { newEditState } from "../editor/editState";
import { change, endGroup, startHistory, undo } from "../lib/history";
import { boxNote, noteKey, readBoxes, sendBox, withBoxResult } from "./itemBoxServer";

const box = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
const answer = { "7": null, "8": { box, touches: ["left"], empty: false }, "9": { box, touches: [], empty: true },
  "11": { box, touches: ["left"], cut: ["left"], left_out: true, empty: false }, "12": { box, touches: [], cut: [], left_out: true, empty: false } };

describe("each cutout version's box", () => {
  it("is read by version; the whole photo is null, not unknown", () => {
    const boxes = readBoxes(answer)!;
    expect(boxes[8]).toEqual({ box, cut: false, leftOut: false, empty: false });
    expect(boxes[11]).toEqual({ box, cut: true, leftOut: true, empty: false });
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
    expect(await sendBox("a", box, 7)).toEqual({ revision: 8, boxes: readBoxes(answer) });
    await sendBox("a", null, 8);
    expect(calls.map(([url, init]) => [init.method, url, JSON.parse(init.body as string)])).toEqual([
      ["PUT", "/api/images/a/box", { box, revision: 7 }],
      ["PUT", "/api/images/a/box", { box: null, revision: 8 }],
    ]);
  });
});
