import { describe, expect, it } from "vitest";
import { newEditState, type EditState } from "../editor/editState";
import { outputToPhoto } from "../editor/geometry";
import type { Check } from "./select";
import { applyTapResult, checkMessage, fingerprint, isThin, photoToOutput, removeRisk, riskier, withTapResult } from "./tap";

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

describe("removeRisk", () => {
  const area = (share: number, inside_item?: number | null) => ({ share, inside_item });
  it("warns about part of the item, and about most of the picture when no item was chosen", () => {
    expect(removeRisk([area(0.1, 0.2)])).toBe("plain");
    expect(removeRisk([area(0.1, 0.6)])).toBe("part");
    expect(removeRisk([area(0.6, 0.6)])).toBe("part");
    expect(removeRisk([area(0.6, null)])).toBe("most");
    expect(removeRisk([area(0.5)])).toBe("plain");
  });
  it("adds parts up, and a smaller size takes the warning away", () => {
    expect(removeRisk([area(0.3), area(0.3)])).toBe("most");
    expect(removeRisk([area(0.3), area(0.1)])).toBe("plain");
    expect(removeRisk([area(0.1), area(0.1, 0.9)])).toBe("part");
  });
  it("knows more than was agreed to", () => {
    expect(riskier("most", "plain")).toBe(true);
    expect(riskier("part", "most")).toBe(true);
    expect(riskier("most", "most")).toBe(false);
    expect(riskier("plain", "part")).toBe(false);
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
