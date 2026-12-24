import { describe, expect, it } from "vitest";
import { newEditState, readEditState, type EditState } from "../editor/editState";
import { judge } from "./repair";

// The photo was retaken once: picture 2, its cutout 3. The old picture's cutout was 1; 4 was of a retake since undone
const look = (cutout: number | null, more: object = {}): EditState => { const s = newEditState(cutout); return readEditState({ ...s, ...more, source: { ...s.source, ...(more as { source?: object }).source } }); };
const cover = (x: number) => ({ x, y: 0.1, width: 0.2, height: 0.1, color: "#14161a" });
const erase = { mode: "erase", size: 0.05, points: [0.1, 0.1, 0.2, 0.2] }, restore = { ...erase, mode: "restore" };
const on = (theirs: EditState, mine?: { state: EditState; picture?: number }) => judge(theirs, 2, [3], mine);
const ask = (about: string) => ({ kind: "ask", about });

describe("an edit damaged before pictures were numbered", () => {
  it("one of the present picture, one that names nothing, and any on an older server are left alone", () => {
    expect(on(look(3, { covers: [cover(0.1)] }))).toEqual({ kind: "fine" });
    expect(on(look(null, { covers: [cover(0.1)] }))).toEqual({ kind: "fine" });
    expect(judge(look(1), undefined, undefined)).toEqual({ kind: "fine" });
  });
  it("surely old and hiding nothing: its look goes to the new cutout", () => {
    expect(on(look(1, { background: { kind: "color", color: "#ffffff" } }))).toEqual({ kind: "repair" });
  });
  it("a cover, a stroke or a crop may have been made on the new photo: asked, never dropped", () => {
    for (const more of [{ covers: [cover(0.1)] }, { brush: [erase] }, { crop: { x: 0.1, y: 0, width: 0.8, height: 1 } }]) {
      expect(on(look(1, more))).toEqual(ask("hiddenParts"));
    }
  });
  it("a cutout the server doesn't have, or a list that couldn't be read: asked, hidden parts or not", () => {
    expect(on(look(4))).toEqual(ask("hiddenParts"));
    expect(judge(look(4), 2, undefined)).toEqual(ask("hiddenParts"));
    expect(on(look(4), { state: look(3), picture: 2 })).toEqual(ask("versions"));
  });
  it("an old repaired original gives it away too, one of the new picture isn't dropped", () => {
    expect(on(look(null, { source: { originalRevision: 2 } }))).toEqual({ kind: "repair" });
    expect(on(look(3, { source: { originalRevision: 1 } }))).toEqual(ask("hiddenParts"));
    expect(on(look(1, { source: { originalRevision: 5 } }))).toEqual(ask("hiddenParts"));
  });
});

describe("this device has a copy", () => {
  const mine = (more: object = {}, cutout = 3, picture?: number) => ({ state: look(cutout, more), picture });
  it("it fits, by its number or by its cutout, and hides all the edit hides: used whole", () => {
    expect(on(look(1), mine({}, 3, 2))).toEqual({ kind: "copy" });
    expect(on(look(1, { covers: [cover(0.1)] }), mine({ covers: [cover(0.4), cover(0.1)] }))).toEqual({ kind: "copy" });
    expect(on(look(1, { brush: [erase] }), mine({ brush: [erase, { ...erase, size: 0.1 }] }))).toEqual({ kind: "copy" });
    expect(on(look(1, { crop: { x: 0.1, y: 0, width: 0.8, height: 1 } }), mine({ crop: { x: 0.2, y: 0, width: 0.5, height: 1 } }))).toEqual({ kind: "copy" });
  });
  it("the edit hides one thing more: a third device may have hidden it on the new photo, so it's asked", () => {
    const more: [object, object][] = [
      [{ covers: [cover(0.1), cover(0.4)] }, { covers: [cover(0.1)] }],
      [{ brush: [erase] }, {}],
      [{ brush: [erase] }, { brush: [erase, restore] }],
      [{ crop: { x: 0.1, y: 0, width: 0.8, height: 1 } }, {}],
      [{ crop: { x: 0.1, y: 0, width: 0.8, height: 1 } }, { crop: { x: 0.2, y: 0, width: 0.5, height: 1 }, orient: { rotate: 90, flip: false } }],
      [{}, { source: { removeBackground: false } }],
    ];
    for (const [theirs, here] of more) expect(on(look(1, theirs), mine(here))).toEqual(ask("versions"));
  });
  it("it can't be told whether it fits: asked", () => {
    expect(on(look(1), { state: look(null) })).toEqual(ask("versions"));
  });
  it("it is of an old picture itself: no help, so as without one", () => {
    expect(on(look(1), mine({}, 1, 0))).toEqual({ kind: "repair" });
    expect(on(look(1, { covers: [cover(0.1)] }), mine({ covers: [cover(0.1)] }, 1))).toEqual(ask("hiddenParts"));
  });
});
