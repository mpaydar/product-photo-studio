import { expect, it, vi } from "vitest";
import { isCurrent, isHeld, JOB, keptJob, notShown, pictureMark, type FileJob } from "./fileJob";
import { newCollage, placeLabels } from "./build";
import { edit } from "../editor/editState";
import { readPictureState, type PictureState } from "./pictureState";

const photo = (n: number) => ({ key: `k${n}`, imageId: `i${n}`, width: 1200, height: 900, cutoutRevision: 1, editRevision: 0, screenshot: false, covers: [] });
const plain = newCollage([photo(1), photo(2)]);
const hiding = (p: PictureState): PictureState => ({
  ...p, layers: p.layers.map((l, i) => (i ? l : { ...l, edit: edit(l.edit, { covers: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.1, color: "#14161a" }] }) })),
});
const picture = {} as never;

it("refuses a file when a photo with a hidden part isn't there", () => {
  const p = hiding(plain);
  expect(notShown(p, { layers: { "layer-2": { photo: picture } } })).toBe(true);
  expect(notShown(p, { layers: { "layer-1": { photo: picture }, "layer-2": { photo: picture } } })).toBe(false);
  // Nothing hidden in the one that is missing
  expect(notShown(p, { layers: { "layer-1": { photo: picture } } })).toBe(false);
});

const job = (p: PictureState): FileJob => ({ serverId: "s", of: pictureMark(p), file: { id: "f", status: "done", download_url: "/x", safe: false } });

it("a file made before a part was hidden is not this collage's file any more", () => {
  expect(isCurrent(job(plain), plain)).toBe(true);
  expect(isCurrent(job(plain), hiding(plain))).toBe(false);
  // Shown again: what was made with it hidden isn't either
  expect(isCurrent(job(hiding(plain)), plain)).toBe(false);
  // Kept by an older version, which didn't say what it was made from: made again
  expect(isCurrent({ ...job(plain), of: undefined }, plain)).toBe(false);
  expect(isCurrent(job(plain), undefined)).toBe(false);
});

it("a file is only asked for when the server holds this very picture", () => {
  const p = hiding(plain);
  const of = pictureMark(p);
  expect(isHeld({ picture: p }, of)).toBe(true);
  // Refused: what the server has is older, without the hidden part
  expect(isHeld({ picture: p, unsent: false, serverProblem: "Photo not found" }, of)).toBe(false);
  expect(isHeld({ picture: p, unsent: true }, of)).toBe(false);
  expect(isHeld({ picture: plain }, of)).toBe(false);
  expect(isHeld(undefined, of)).toBe(false);
});

it("still is after a reload, with its labels measured again", () => {
  const p = placeLabels({ ...plain, layers: plain.layers.map((l) => ({ ...l, label: { text: "Works", lines: ["Works"], corner: "bottom-left" as const, box: { x: 0, y: 0, width: 0, height: 0 }, size: 0.03 } })) });
  const again = readPictureState(JSON.parse(JSON.stringify(p)));
  const measured = { ...again, layers: again.layers.map((l) => ({ ...l, label: l.label && { ...l.label, box: { ...l.label.box, width: 0.31 } } })), design: { ...(plain.design as object), said: true } };
  expect(isCurrent(job(p), measured)).toBe(true);
  expect(isCurrent(job(p), { ...measured, layers: measured.layers.map((l) => ({ ...l, label: l.label && { ...l.label, text: "Dent" } })) })).toBe(false);
});

it("reads what is kept, and nothing broken", () => {
  const store: Record<string, string> = { [JOB("c")]: JSON.stringify(job(plain)), [JOB("bad")]: "{", [JOB("old")]: "{}" };
  vi.stubGlobal("localStorage", { getItem: (k: string) => store[k] ?? null });
  expect(["c", "bad", "old", "none"].map((k) => !!keptJob(k))).toEqual([true, false, false, false]);
  vi.unstubAllGlobals();
});
