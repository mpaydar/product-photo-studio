import { expect, it } from "vitest";
import { forcedAnswers, readCamTest } from "./camtest";
import { blindLabel, MOTION_TIP, offInOrder, pickTip, TIPS, worstOf } from "./checks";

it("shows one tip, the worst for the cutout first; Ready only when all are right", () => {
  expect(pickTip([])).toEqual({ tip: undefined, loud: false, ready: false });
  expect(pickTip([{ id: "blur", ok: true }, { id: "level", ok: true }])).toEqual({ tip: undefined, loud: false, ready: true });
  expect(pickTip([{ id: "level", ok: false, tip: "L" }, { id: "dark", ok: false, tip: "D" }, { id: "blur", ok: false, tip: "B" }]).tip).toBe("B");
});

it("the test flag forces a state and a tilt, only when in the address", () => {
  expect(readCamTest("https://x.test/#/item/1")).toEqual({});
  expect(readCamTest("https://x.test/?camtest=blur&camtilt=10,-3#/item/1")).toEqual({ state: "blur", tilt: { pitch: 10, roll: -3 } });
  expect(readCamTest("https://x.test/#/item/1?camtest=ok")).toEqual({ state: "ok" });
  expect(readCamTest("https://x.test/?camtest=nonsense&camtilt=a,b")).toEqual({});
  const glare = forcedAnswers("glare");
  expect(pickTip(glare).tip).toBe(TIPS.glare);
  expect(pickTip(forcedAnswers("glare").map((a) => ({ ...a, ok: true }))).ready).toBe(true);
});

it("blur and a cut-off item are loud and hold back Ready; size, light and contrast are quiet hints that don't", () => {
  expect(pickTip([{ id: "blur", ok: false, tip: "B" }, { id: "small", ok: false, tip: "S" }])).toEqual({ tip: "B", loud: true, ready: false });
  expect(pickTip([{ id: "cut-off", ok: false, tip: "C" }])).toMatchObject({ loud: true, ready: false });
  for (const id of ["small", "low-contrast", "glare", "dark", "bright"] as const) {
    expect(pickTip([{ id: "blur", ok: true }, { id, ok: false, tip: "Q" }])).toEqual({ tip: "Q", loud: false, ready: true });
  }
  // The level as built (no tilt data yet): a hint when off, and Ready waits for it
  expect(pickTip([{ id: "blur", ok: true }, { id: "level", ok: false, tip: "L" }])).toEqual({ tip: "L", loud: true, ready: false });
});

it("motion not allowed is a quiet hint, last: it never holds back Ready", () => {
  const motion = { id: "motion" as const, ok: false, tip: MOTION_TIP };
  expect(pickTip([{ id: "blur", ok: true }, motion])).toEqual({ tip: MOTION_TIP, loud: false, ready: true });
  expect(pickTip([{ id: "small", ok: false, tip: TIPS.small }, motion]).tip).toBe(TIPS.small);
});

it("camcaps=1 asks for the controls readout; anything else doesn't", () => {
  expect(readCamTest("https://x/?camcaps=1#/").caps).toBe(true);
  expect(readCamTest("https://x/?camcaps=yes#/").caps).toBeUndefined();
  expect(readCamTest("https://x/#/?camcaps=1").caps).toBe(true);
});

it("a blind round names each photo by what would have shown: ready, else the worst check (loud before quiet)", () => {
  expect(blindLabel([{ id: "blur", ok: true }], true)).toBe("ready");
  expect(blindLabel([{ id: "small", ok: false, tip: "S" }, { id: "blur", ok: false, tip: "B" }], false)).toBe("blur");
  expect(worstOf([{ id: "dark", ok: false, tip: "D" }, { id: "level", ok: false, tip: "L" }])).toBe("level");
  expect(worstOf([{ id: "glare", ok: false, tip: "G" }, { id: "dark", ok: false, tip: "D" }])).toBe("dark");
  expect(blindLabel([], false)).toBe("waiting");
  expect(offInOrder([{ id: "glare", ok: false, tip: "G" }, { id: "blur", ok: true }, { id: "dark", ok: false, tip: "D" }, { id: "level", ok: false, tip: "L" }])).toEqual(["level", "dark", "glare"]);
  expect(readCamTest("https://x/?camblind=2#/").blind).toBe(2);
  expect(readCamTest("https://x/?camblind=0#/").blind).toBeUndefined();
  expect(readCamTest("https://x/?camblind=x#/").blind).toBeUndefined();
});
