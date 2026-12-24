import { expect, it } from "vitest";
import { MAX_COVERS, newEditState, type Cover } from "../editor/editState";
import { ApiError } from "../lib/http";
import { change, mapHistory, startHistory, undo } from "../lib/history";
import { withCovers, type TextRead } from "../studio/textRead";
import type { CoverDeps } from "../studio/saveAllCovers";
import { arrange, newCollage } from "./build";
import { findSerials, nameFirst, namesOf, serialsOf, withFound } from "./serials";
import { readPictureState, type PictureState } from "./pictureState";

const cover = (x: number, style: Cover["style"] = "mosaic"): Cover => ({ x, y: 0.1, width: 0.2, height: 0.05, color: "#14161a", style });
const photo = (n: number, covers: Cover[] = []) => ({ key: `k${n}`, imageId: `i${n}`, width: 1000, height: 1000, cutoutRevision: 1, editRevision: 0, screenshot: n === 3, covers });
const made = () => newCollage([photo(1, [cover(0.5, "solid")]), photo(2), photo(3)]);
const covers = (p: PictureState, i = 0) => p.layers[i].edit.covers ?? [];

it("a new collage waits for every photo and screenshot, also after a change of layout and a reload; an older one for none", () => {
  const p = made();
  const ids = ["layer-1", "layer-2", "layer-3"];
  expect(serialsOf(p)).toEqual({ waiting: ids, unchecked: [] });
  expect(serialsOf(arrange(p, {}, { shape: "wide" })).waiting).toEqual(ids);
  expect(serialsOf(readPictureState(JSON.parse(JSON.stringify(p)))).waiting).toEqual(ids);
  expect(serialsOf({ ...p, design: {} })).toEqual({ waiting: [], unchecked: [] });
});

it("puts what was found under what the seller hid, once, and leaves the rest alone", () => {
  const p = made();
  const next = withFound(p, "layer-1", [cover(0.1), cover(0.5, "solid")]);
  // First in the list, so "Undo cover" takes away the seller's own last one, never this
  expect(covers(next)).toEqual([cover(0.1), cover(0.5, "solid")]);
  expect(serialsOf(next).waiting).toEqual(["layer-2", "layer-3"]);
  expect(next.layers.slice(1)).toEqual(p.layers.slice(1));
  expect(next.layers[0].frame).toEqual(p.layers[0].frame);
  // Known already: nothing changes, also when it's told twice
  expect(withFound(next, "layer-1", [cover(0.1)])).toBe(next);
});

it("says what couldn't be checked, also when there's no room left for what was found", () => {
  expect(serialsOf(withFound(made(), "layer-2", null))).toEqual({ waiting: ["layer-1", "layer-3"], unchecked: ["layer-2"] });
  const full = newCollage([photo(1, Array.from({ length: MAX_COVERS }, (_, i) => cover(i / 100))), photo(2)]);
  const next = withFound(full, "layer-1", [cover(0.7)]);
  expect(covers(next)).toHaveLength(MAX_COVERS);
  expect(serialsOf(next).unchecked).toEqual(["layer-1"]);
});

it("arrives in every step, so undoing something else never shows it again", () => {
  const p = made();
  let h = change(startHistory(p), { ...p, background: { kind: "color", color: "#000000" } });
  h = mapHistory(h, (q) => withFound(q, "layer-2", [cover(0.1)]));
  expect(covers(undo(h).present, 1)).toEqual([cover(0.1)]);
});

it("names photos as they're read out: without the file's ending, three at most", () => {
  expect(namesOf(["Front.jpg"])).toBe("Front");
  expect(namesOf(["Front.jpg", "Back.HEIC", "v1.2 box.png"])).toBe("Front, Back, v1.2 box");
  expect(namesOf(["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg"])).toBe("a, b, c and 2 more");
  expect(namesOf([""])).toBe("a photo");
  // At the start of a sentence
  expect(nameFirst("")).toBe("A photo");
  expect(nameFirst("iPhone box.jpg")).toBe("iPhone box");
  expect(nameFirst(`${"x".repeat(60)}.jpg`)).toBe(`${"x".repeat(39)}…`);
});

const done = (over: Partial<TextRead> = {}): TextRead => ({ status: "done", cover: [{ id: "c1", kind: "serial", conf: "high", apply: true, box: [100, 200, 300, 250], line_height: 30 }], ...over });
const deps = (answers: (TextRead | Error)[], applied: string[] = []): CoverDeps => {
  let t = 0;
  const next = async () => { const a = answers.length > 1 ? answers.shift()! : answers[0]; if (a instanceof Error) throw a; return a; };
  return { read: next, ask: next, applied: () => new Set(applied), wait: async (ms) => { t += ms; }, now: () => t };
};
const asked = { key: "k", imageId: "i", width: 1000, height: 1000 };

it("reads on past the first minute, and finds the serial", async () => {
  const slow = Array.from({ length: 90 }, (): TextRead => ({ status: "running" }));
  const found = await findSerials(asked, () => false, deps([...slow, done()]));
  expect(found).toEqual(withCovers(newEditState(), [{ x: 0.1, y: 0.2, width: 0.2, height: 0.05, color: "#14161a", style: "mosaic", line: 0.03 }])!.covers);
});

it("a serial the seller showed again stays shown, and a failed read is never 'none found'", async () => {
  expect(await findSerials(asked, () => false, deps([done()], ["c1"]), async () => [])).toEqual([]);
  expect(await findSerials(asked, () => false, deps([{ status: "failed" }]))).toBeNull();
  expect(await findSerials(asked, () => false, deps([new Error("offline")]))).toBeNull();
  // Its size isn't known, so a cover could land in the wrong place
  expect(await findSerials({ ...asked, width: undefined }, () => false, deps([done()]))).toBeNull();
});

it("stops when the collage is closed", async () => {
  expect(await findSerials(asked, () => true, deps([{ status: "running" }]))).toBeUndefined();
});

it("a photo that's gone from the server is not 'nothing found'; a server without the check is", async () => {
  expect(await findSerials(asked, () => false, deps([new ApiError("Photo not found", 404, { code: "not_found" })]))).toBeNull();
  expect(await findSerials(asked, () => false, deps([new ApiError("Not Found", 404)]))).toEqual([]);
});

it("one the editor hid already is hidden here too, from the photo's edit; not known is never 'shown again'", async () => {
  // After a retake the editor opens first: it hides the serial and notes it as done, and the collage has nothing yet
  expect(await findSerials(asked, () => false, deps([done()], ["c1"]), async () => [cover(0.1)])).toEqual([cover(0.1)]);
  expect(await findSerials(asked, () => false, deps([done()], ["c1"]), async () => undefined)).toBeNull();
  // Nothing noted: the photo's edit has nothing to add, so it isn't asked
  expect(await findSerials(asked, () => false, deps([done()]), async () => { throw new Error("asked"); })).toHaveLength(1);
});
