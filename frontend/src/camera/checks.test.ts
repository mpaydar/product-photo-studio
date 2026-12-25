import { expect, it } from "vitest";
import { forcedAnswers, readCamTest } from "./camtest";
import { pickTip, TIPS } from "./checks";

it("shows one tip, the worst for the cutout first; Ready only when all are right", () => {
  expect(pickTip([])).toEqual({ tip: undefined, ready: false });
  expect(pickTip([{ id: "blur", ok: true }, { id: "level", ok: true }])).toEqual({ tip: undefined, ready: true });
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
