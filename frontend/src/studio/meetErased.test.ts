import { describe, expect, it, vi } from "vitest";
import { edit, MAX_STROKES, newEditState, readEditState, type EditState } from "../editor/editState";
import { turnRight } from "../editor/geometry";

vi.mock("./server", () => ({ getEdit: vi.fn(), putEdit: vi.fn() }));
const { meetEdits, meetSince } = await import("./edits");

const look = (changes: Partial<EditState> = {}) => readEditState({ ...newEditState(5), ...changes });
const erase = { mode: "erase" as const, size: 0.1, points: [0.5, 0.5, 0.6, 0.5] };
const other = { ...erase, points: [0.1, 0.1, 0.2, 0.1] };
const back = { ...erase, mode: "restore" as const };
const small = { x: 0, y: 0, width: 0.5, height: 0.5 };
const turned = { rotate: 90 as const, flip: false };

/** Either nothing is decided (undefined: the seller is asked), or every erase of either comes after every part brought back over it. */
const erasedStays = (met: ReturnType<typeof meetEdits>, ...erased: EditState["brush"]) => {
  if (!met) return true;
  const last = met.state.brush.map((s) => s.mode).lastIndexOf("restore");
  return erased.every((e) => met.state.brush.findLastIndex((s) => JSON.stringify(s) === JSON.stringify(e)) > last);
};

describe("a photo changed on two devices: what either erased never shows again", () => {
  it("tapped away on both: neither cutout version has the other's, so neither is taken", () => {
    const here = look({ source: newEditState(6).source, crop: small });
    const server = look({ source: newEditState(7).source });
    expect(meetEdits(here, server)).toBeUndefined();
    expect(meetEdits({ ...server, crop: small }, here)).toBeUndefined();
  });

  it("a part brought back here isn't painted over what was erased there", () => {
    expect(erasedStays(meetEdits(look({ brush: [other, back] }), look({ brush: [other, erase] })), erase)).toBe(true);
  });

  it("nor is one both already had, when more was erased there since", () => {
    const more = { ...erase, size: 0.2 };
    expect(erasedStays(meetEdits(look({ brush: [erase, back], crop: small }), look({ brush: [erase, back, more] })), more)).toBe(true);
  });

  it("an editor open meanwhile: a part brought back here isn't painted over what was erased there either", () => {
    const opened = look({ brush: [other] });
    expect(erasedStays(meetSince(opened, look({ brush: [other, back] }), look({ brush: [other, erase] })), erase)).toBe(true);
  });

  it("the same crop of a photo turned on one of them is another part of it", () => {
    expect(meetEdits(look({ orient: turned, crop: small }), look({ crop: small }))).toBeUndefined();
    expect(meetEdits(look({ crop: small }), look({ orient: turned, crop: small }))).toBeUndefined();
  });

  it("tapped away here with nothing else changed is a change too, also when the server's version is newer", () => {
    expect(meetEdits(look({ source: newEditState(6).source }), look({ adjust: { brightness: 0.3, contrast: 0 } }))).toBeUndefined();
    expect(meetEdits(look({ source: newEditState(6).source }), look({ source: newEditState(7).source }))).toBeUndefined();
  });

  it("a part brought back on one and not on the other: it may have been undone there, so it's asked", () => {
    expect(meetEdits(look({ brush: [erase, back] }), look({ brush: [erase] }))).toBeUndefined();
    expect(meetEdits(look({ brush: [erase], crop: small }), look({ brush: [erase, back] }))).toBeUndefined();
  });

  it("an editor open meanwhile: a part brought back isn't painted over what was tapped away on the other", () => {
    const tapped = newEditState(6).source, opened = look();
    expect(meetSince(opened, look({ brush: [back] }), look({ source: tapped }))).toBeUndefined();
    expect(meetSince(opened, look({ source: tapped }), look({ brush: [back] }))).toBeUndefined();
  });

  it("an editor open meanwhile: a crop here and a turn there don't mean the same part", () => {
    expect(meetSince(look(), look({ crop: small }), look({ orient: turned }))).toBeUndefined();
    expect(meetSince(look(), look({ crop: small }), look({ orient: turned, crop: small }))).toBeUndefined();
  });

  it("more strokes together than an edit can hold: asked, as the last ones would be left out", () => {
    const many = (y: number) => Array.from({ length: Math.ceil(MAX_STROKES * 0.6) }, (_, i) => ({ ...erase, points: [i / 1000, y, i / 1000, y + 0.1] }));
    expect(meetEdits(look({ brush: many(0.1) }), look({ brush: many(0.6) }))).toBeUndefined();
    expect(meetSince(look(), look({ brush: many(0.1) }), look({ brush: many(0.6) }))).toBeUndefined();
  });

  it("hidden twice when it opened, and each side took one off: the crop widened here, the erase undone there", () => {
    const base = look({ crop: { x: 0, y: 0, width: 0.5, height: 1 }, brush: [{ mode: "erase", size: 0.1, points: [0.8, 0.5] }] });
    const wider = edit(base, { crop: { x: 0, y: 0, width: 1, height: 1 } }), undone = edit(base, { brush: [] });
    expect(meetSince(base, wider, undone)).toBeUndefined();
    expect(meetSince(base, undone, wider)).toBeUndefined();
  });
  it("cropped tighter here, tapped there: still brought together", () => {
    const base = look(), tighter = edit(base, { crop: { x: 0, y: 0, width: 0.5, height: 1 } });
    const tapped = edit(base, { source: { ...base.source, cutoutRevision: base.source.cutoutRevision! + 1 } });
    expect(meetSince(base, tighter, tapped)?.state).toMatchObject({ crop: tighter.crop, source: tapped.source });
  });

  it("the same with the editor's own Turn: the crop would be of another side", () => {
    const base = look(), cropped = edit(base, { crop: { x: 0.4, y: 0, width: 0.6, height: 1 } });
    expect(meetSince(base, cropped, turnRight(base))).toBeUndefined();
    expect(meetEdits(cropped, turnRight(base))).toBeUndefined();
  });

  it("the photo with its background never shows when the background was removed on either", () => {
    const none = { removeBackground: false, originalRevision: null, cutoutRevision: null };
    const original = { ...newEditState(5).source, removeBackground: false };
    // No cutout yet on one: the other's is used, and shown
    expect(meetEdits(look({ source: none, crop: small }), look())?.state.source).toMatchObject({ removeBackground: true, cutoutRevision: 5 });
    expect(meetEdits(look({ crop: small }), look({ source: none }))?.state.source).toMatchObject({ removeBackground: true, cutoutRevision: 5 });
    // The same cutout, and one shows the original
    expect(meetEdits(look({ source: original, crop: small }), look())?.state.source.removeBackground).toBe(true);
    expect(meetEdits(look({ crop: small }), look({ source: original }))?.state.source.removeBackground).toBe(true);
    expect(meetEdits(look({ source: original, crop: small }), look({ source: original }))?.state.source.removeBackground).toBe(false);
  });

  it("an editor open meanwhile: the original shown on one doesn't bring back what the other erased since", () => {
    const original = { ...newEditState(5).source, removeBackground: false }, tapped = newEditState(6).source, opened = look();
    expect(meetSince(opened, look({ source: original }), look({ source: tapped }))).toBeUndefined();
    expect(meetSince(opened, look({ source: original }), look({ brush: [erase] }))).toBeUndefined();
    expect(meetSince(opened, look({ source: tapped }), look({ source: original }))).toBeUndefined();
    expect(meetSince(opened, look({ brush: [erase] }), look({ source: original }))).toBeUndefined();
    // Nothing erased elsewhere since: the seller's own choice here
    expect(meetSince(opened, look({ source: original }), look({ crop: small }))?.state.source.removeBackground).toBe(false);
  });

  it("an editor open meanwhile: a part brought back, and undone here, stays away", () => {
    const opened = look({ brush: [back] }), light = { brightness: 0.3, contrast: 0 };
    expect(meetSince(opened, look(), look({ brush: [back], adjust: light }))?.state.brush).toEqual([]);
    expect(meetSince(opened, look({ source: newEditState(6).source }), look({ brush: [back], adjust: light }))?.state.brush).toEqual([]);
    // Undone here, and more erased there: asked
    expect(meetSince(opened, look(), look({ brush: [back, erase] }))).toBeUndefined();
  });

  it("still brought together when nothing can show", () => {
    // Erased on both
    expect(meetEdits(look({ brush: [erase] }), look({ brush: [other] }))?.state.brush).toEqual([other, erase]);
    // Both have the part that was brought back; only erased since, on either
    expect(meetEdits(look({ brush: [erase, back, other], crop: small }), look({ brush: [erase, back, erase] }))?.state.brush).toEqual([erase, back, erase, other]);
    // One of them has no cutout version of its own yet
    expect(meetEdits(look({ source: { ...newEditState(5).source, cutoutRevision: null }, crop: small }), look())?.state.source.cutoutRevision).toBe(5);
    // Turned, and cropped on neither
    expect(meetEdits(look({ orient: turned, brush: [erase] }), look())?.state.orient.rotate).toBe(90);
    // Brought back in the open editor, with nothing erased elsewhere since
    expect(meetSince(look({ brush: [erase] }), look({ brush: [erase, back] }), look({ brush: [erase], crop: small }))?.state.brush).toEqual([erase, back]);
  });
});
