import { describe, expect, it } from "vitest";
import { change, endGroup, redo, startHistory, undo } from "../lib/history";
import { newEditState, type EditState } from "../editor/editState";
import { outputToPhoto } from "../editor/geometry";
import type { Check } from "./select";
import { applyTapResult, checkMessage, fingerprint, isThin, keepOutcome, takeBackTap, withoutTap, withOtherSize, photoToOutput, withTapResult } from "./tap";

const place = { x: 30, y: 20, width: 400, height: 300 };
const check = (kind: Check["kind"], name: string | null): Check => ({
  kind, name, box: { x: 0, y: 0, width: 0.1, height: 0.1 }, point: [0.05, 0.05], mask: "",
});

describe("photoToOutput", () => {
  it("undoes outputToPhoto for every turn, mirrored or not", () => {
    for (const rotate of [0, 90, 180, 270] as const) {
      for (const flip of [false, true]) {
        const state = { crop: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 }, orient: { rotate, flip } };
        const photo = outputToPhoto({ x: 130, y: 95 }, place, state);
        const back = photoToOutput(photo, place, state);
        expect(back.x).toBeCloseTo(130, 6);
        expect(back.y).toBeCloseTo(95, 6);
      }
    }
  });
});

describe("isThin", () => {
  it("knows a cable from a mug", () => {
    expect(isThin({ mask: "", share: 0.01, box: { x: 0, y: 0, width: 0.3, height: 0.02 } })).toBe(true);
    expect(isThin({ mask: "", share: 0.05, box: { x: 0, y: 0, width: 0.08, height: 0.1 } })).toBe(false);
    expect(isThin({ mask: "", share: 0.2, box: { x: 0, y: 0, width: 0.8, height: 0.1 } })).toBe(false);
  });
});

describe("withTapResult", () => {
  it("uses the new cutout and clears the strokes the server drew in", () => {
    const state: EditState = { ...newEditState(3), brush: [{ mode: "erase", size: 0.02, points: [0.1, 0.1, 0.2, 0.2] }] };
    const next = withTapResult(state, 7);
    expect(next.source.cutoutRevision).toBe(7);
    expect(next.brush).toEqual([]);
    expect(state.brush).toHaveLength(1);
  });
});

describe("applyTapResult", () => {
  const a = { mode: "erase" as const, size: 0.02, points: [0.1, 0.1, 0.2, 0.2] };
  const b = { mode: "restore" as const, size: 0.03, points: [0.5, 0.5, 0.6, 0.6] };
  it("keeps changes made while the tap was out and drops only the strokes drawn in", () => {
    const before: EditState = { ...newEditState(3), brush: [a] };
    // Meanwhile the seller painted another stroke and turned the light up
    const latest: EditState = { ...before, brush: [a, b], adjust: { brightness: 0.2, contrast: 0 } };
    const next = applyTapResult(latest, 8, before.brush);
    expect(next.source.cutoutRevision).toBe(8);
    expect(next.brush).toEqual([b]);
    expect(next.adjust.brightness).toBe(0.2);
  });
  it("Less and More after a tap keep strokes painted since", () => {
    const afterTap: EditState = { ...newEditState(8), brush: [b] };
    expect(applyTapResult(afterTap, 9, [a]).brush).toEqual([b]);
  });
});

describe("fingerprint", () => {
  it("tells masks of the same length apart", () => {
    expect(fingerprint("data:image/png;base64,AAAAxyz")).not.toBe(fingerprint("data:image/png;base64,AAABxyz"));
  });
});

describe("checkMessage", () => {
  it("names two things touching the item", () => {
    expect(checkMessage([check("touching", "cable"), check("touching", "mug")])).toBe("A cable and a mug are touching your item.");
  });
  it("uses the seller's name for the item", () => {
    expect(checkMessage([check("touching", "spoon")], "the iMac")).toBe("A spoon is touching the iMac.");
  });
  it("says what is in front, with the retake advice", () => {
    expect(checkMessage([check("in_front", "cable")])).toBe(
      "The cable is in front of your item. Move it and retake for the most honest photo.",
    );
  });
  it("never guesses a name", () => {
    expect(checkMessage([check("touching", null)])).toBe("Something is touching your item.");
    expect(checkMessage([check("near", null), check("near", null)])).toBe("Two things are close to your item.");
  });
  it("says a hand plainly and never names a person", () => {
    expect(checkMessage([check("in_front", "hand")])).toBe("Your hand is in the photo.");
    expect(checkMessage([check("in_front", "hand"), check("near", "cup")])).toBe("Your hand is in the photo. A cup is close to your item.");
  });
  it("says what else is in the photo, last", () => {
    expect(checkMessage([check("also", "phone")])).toBe("There's also a phone in the photo. Buyers may think it's included.");
    expect(checkMessage([check("also", "remote"), check("touching", "cable")])).toBe(
      "A cable is touching your item. There's also a remote in the photo. Buyers may think it's included.",
    );
    expect(checkMessage([check("also", "cup"), check("also", "phone")])).toBe(
      "There are also a cup and a phone in the photo. Buyers may think they're included.",
    );
  });
  it("handles plural names and articles", () => {
    expect(checkMessage([check("near", "papers")])).toBe("Some papers are close to your item.");
    expect(checkMessage([check("touching", "earbud")])).toBe("An earbud is touching your item.");
  });
});

describe("keepOutcome", () => {
  it("Add that added nothing: the photo stays as it was, no step, no check, and it says so", () => {
    expect(keepOutcome(false, false)).toEqual({ edit: "stay", check: false, nothing: true });
  });
  it("Less that leaves nothing added: the tap's own step goes, and it says so", () => {
    expect(keepOutcome(false, true)).toEqual({ edit: "undo", check: false, nothing: true });
  });
  it("an older server doesn't say, and Start over gets null: as before", () => {
    for (const added of [true, null, undefined]) {
      expect(keepOutcome(added, false)).toEqual({ edit: "take", check: true, nothing: false });
      expect(keepOutcome(added, true)).toEqual({ edit: "take", check: false, nothing: false });
    }
  });
});

describe("takeBackTap", () => {
  const stroke = (at: number) => ({ mode: "erase" as const, size: 0.02, points: [at, at, at + 0.1, at + 0.1] });
  it("only the tap goes: its cutout, not what was done since; the strokes drawn into it come back", () => {
    const before: EditState = { ...newEditState(3), brush: [stroke(0.1)] };
    const tapped = applyTapResult(before, 4, before.brush);
    const since: EditState = { ...tapped, brush: [stroke(0.5)], crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 } };
    const back = takeBackTap(since, before);
    expect(back.source.cutoutRevision).toBe(3);
    expect(back.brush).toEqual([stroke(0.1), stroke(0.5)]);
    expect(back.crop).toEqual(since.crop);
    expect(takeBackTap(tapped, before)).toEqual(before);
  });
});

describe("withoutTap", () => {
  const stroke = (at: number) => ({ mode: "erase" as const, size: 0.02, points: [at, at, at + 0.1, at + 0.1] });
  const start: EditState = newEditState(3), before: EditState = { ...start, brush: [stroke(0.1)] };
  const tapped = applyTapResult(before, 4, before.brush);
  const added = endGroup(change(change(startHistory(start), before), tapped, "tap"));
  const revisions = (h: typeof added) => [...h.past, h.present, ...h.future].map((s) => s.source.cutoutRevision);
  it("Add, then Less down to nothing: no step left of it, and no Redo to a cutout the server has dropped", () => {
    const h = withoutTap(added, 4, before);
    expect(h).toEqual({ past: [start], present: before, future: [], group: undefined });
    expect(redo(h)).toBe(h);
    expect(undo(h).present).toEqual(start);
  });
  it("edited since: that stays as its own step, and neither Undo nor Redo reaches the dropped cutout", () => {
    const h = withoutTap(change(added, { ...tapped, brush: [stroke(0.5)] }), 4, before);
    expect(h.present).toEqual({ ...before, brush: [stroke(0.1), stroke(0.5)] });
    expect(h.past).toEqual([start, before]);
    expect(revisions(h)).toEqual([3, 3, 3]);
  });
  it("edited since, then Less twice, the second down to nothing: nothing is left on either cutout", () => {
    const smaller = withOtherSize(change(added, { ...tapped, brush: [stroke(0.5)] }), 4, 5);
    expect(revisions(smaller)).toEqual([3, 3, 5, 5]);
    expect(smaller.present.brush).toEqual([stroke(0.5)]);
    expect(undo(smaller).present.source.cutoutRevision).toBe(5); // the stroke undone, the tap still there
    expect(revisions(withoutTap(smaller, 5, before))).toEqual([3, 3, 3]);
  });
  it("edited since and undone: what could be redone was on the dropped cutout, so it goes", () => {
    const h = withoutTap(undo(change(added, { ...tapped, brush: [stroke(0.5)] })), 4, before);
    expect(h).toMatchObject({ past: [start], present: before, future: [] });
  });
});
