import { describe, expect, it, vi } from "vitest";
import { newEditState, readEditState, type EditState } from "../editor/editState";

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

  it("still brought together when nothing can show", () => {
    // Erased on both
    expect(meetEdits(look({ brush: [erase] }), look({ brush: [other] }))?.state.brush).toEqual([other, erase]);
    // Brought back here on top of everything that was erased there
    expect(meetEdits(look({ brush: [erase, back] }), look({ brush: [erase] }))?.state.brush).toEqual([erase, back]);
    // Turned, and cropped on neither
    expect(meetEdits(look({ orient: turned, brush: [erase] }), look())?.state.orient.rotate).toBe(90);
  });
});
