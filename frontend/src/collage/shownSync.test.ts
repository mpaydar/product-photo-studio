import { afterEach, expect, it, vi } from "vitest";
import { edit, newEditState, type Cover } from "../editor/editState";
import { autoCovers, type CoverFound } from "../studio/textRead";
import type { PictureState } from "./pictureState";
import { coverChanges, reportCoverChanges } from "./shownSync";

afterEach(() => vi.unstubAllGlobals());

const size = { width: 1000, height: 800 };
const find = (id: string, x: number): CoverFound => ({ id, kind: "serial", conf: "high", apply: true, box: [x, 100, x + 200, 140], line_height: 40 });
const finds = [find("c1", 100), find("c2", 500)];
const coverOf = (f: CoverFound) => autoCovers({ status: "done", cover: [f] }, size, new Set(), true).covers[0];
const byHand: Cover = { x: 0.8, y: 0.8, width: 0.1, height: 0.1, color: "#14161a" };
const pic = (covers: Cover[], imageId = "img1") => ({ layers: [{ id: "a", photo: { imageId, batchId: null }, edit: edit(newEditState(2), { covers }) }] }) as unknown as PictureState;

it("names the covers a layer lost and got back, per photo", () => {
  const c1 = coverOf(finds[0]), c2 = coverOf(finds[1]);
  const changes = coverChanges(pic([c1, c2, byHand]), pic([c2, byHand]));
  expect(changes.get("img1")).toEqual({ shown: [c1], hidden: [] });
  expect(coverChanges(pic([c2]), pic([c1, c2])).get("img1")).toEqual({ shown: [], hidden: [c1] });
  expect(coverChanges(pic([c1]), pic([c1])).size).toBe(0);
  expect(coverChanges(undefined, pic([c1])).size).toBe(0);
  expect(coverChanges(pic([c1]), pic([], "other")).size).toBe(0); // another photo in that layer: not a show
});

it("tells the server the find taken off is shown, one put back is hidden, and nothing for the seller's own", async () => {
  const calls: [string, unknown][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") calls.push([url, JSON.parse(String(init.body))]);
    return new Response(JSON.stringify(init?.method === "POST" ? { shown: [] } : { status: "done", cover: finds }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  const c1 = coverOf(finds[0]), c2 = coverOf(finds[1]);
  // c1 taken off; c2 gained without a Show here (from the photo, the merge, or on opening): nothing said for c2
  await reportCoverChanges(coverChanges(pic([c1, byHand]), pic([c2])), () => size);
  expect(calls).toEqual([["/api/images/img1/text/shown", { ids: ["c1"], shown: true }]]);
  calls.length = 0;
  // Undo puts c1 back: hidden again
  await reportCoverChanges(coverChanges(pic([c2]), pic([c1, c2])), () => size);
  expect(calls).toEqual([["/api/images/img1/text/shown", { ids: ["c1"], shown: false }]]);
  calls.length = 0;
  await reportCoverChanges(coverChanges(pic([byHand]), pic([])), () => size);
  expect(calls).toEqual([]);
});
