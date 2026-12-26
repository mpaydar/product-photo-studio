import { expect, it } from "vitest";
import type { StudioPhoto } from "../../studio/photos";
import { NEAR_HOLD_MS, NEAR_TIP, nearAfter, nearCheck, pickTip, TIPS, type CheckAnswer } from "../checks";
import { shotChecks } from "../shotChecks";
import { bigLine, labelsOf } from "./appTip";
import { oneAtATime } from "./smallCopy";
import type { Distance } from "../source";
import { afterSaving, notesOf, shotResult, shownShot, takenWith } from "./shotResult";

const photo = (more: Partial<StudioPhoto>): StudioPhoto => ({ key: "k", name: "a.jpg", status: "ready", ...more });
const edges = (revision: number, check = true) => ({ revision, check, share: 0.2, stretches: [] });
const off = (id: CheckAnswer["id"], tip = "tip"): CheckAnswer => ({ id, ok: false, tip });
const soft = takenWith([off("blur")]);

it("each step is the server's own word; a wait or a lost connection never looks like work", () => {
  expect(shotResult(photo({ status: "uploading" })).sign).toBe("working");
  expect(shotResult(photo({ status: "uploading", note: "Adding…" })).sign).toBe("working");
  expect(shotResult(photo({ status: "uploading", note: "No connection" }))).toEqual({ sign: "waiting", short: "Waiting", text: "No connection" });
  expect(shotResult(photo({ status: "waiting", ahead: 2 })).sign).toBe("waiting");
  expect(shotResult(photo({ status: "waiting", waitReason: "low_memory" })).sign).toBe("waiting");
  expect(shotResult(photo({ status: "removing" })).text).toBe("Removing background…");
  expect(shotResult(photo({ status: "removing", stage: "edges" })).text).toBe("Cleaning the edges…");
  expect(shotResult(photo({ status: "removing", note: "Connection lost. Checking again…" })).sign).toBe("waiting");
});

it("a tick only for a cutout that is there and with no finding", () => {
  expect(shotResult(photo({ cutoutRevision: 1 }))).toMatchObject({ sign: "good", text: "Background removed", more: "Take a quick look at the edges before you post" });
  expect(shotResult(photo({ cutoutRevision: 1 }), soft)).toMatchObject({ sign: "look", short: "Maybe soft" });
  expect(shotResult(photo({ cutoutRevision: 1, edgeCheck: edges(1) }), soft)).toMatchObject({ sign: "look", short: "Look at edges" });
  expect(shotResult(photo({ cutoutRevision: 1, edgeCheck: edges(1, false) })).sign).toBe("good");
  // The check of an earlier cutout says nothing about this one
  expect(shotResult(photo({ cutoutRevision: 2, edgeCheck: edges(1) })).sign).toBe("good");
  expect(shotResult(photo({ stopped: true })).sign).toBe("plain");
});

it("a failure says which: never sent, or not cut out", () => {
  expect(shotResult(photo({ status: "failed" })).short).toBe("Not sent");
  expect(shotResult(photo({ status: "failed", imageId: "1" }), soft).short).toBe("Couldn't cut out");
});

it("at the shutter: the worst fault, and hints only as notes", () => {
  expect(takenWith([{ id: "blur", ok: true }])).toMatchObject({ fault: undefined, notes: [] });
  expect(takenWith([off("dark", "More light"), off("level"), off("blur")]).fault?.short).toBe("Maybe soft");
  expect(takenWith([off("dark", "More light")])).toMatchObject({ fault: undefined, notes: ["More light"] });
  expect(takenWith([off("motion")])).toMatchObject({ fault: undefined, notes: [] });
  expect(takenWith([off("level"), off("angle")]).notes).toHaveLength(1);
});

it("too close only when the phone measured both", () => {
  expect(takenWith([], { distanceM: 0.15, minFocusM: 0.2 }).fault?.short).toBe("Too close");
  expect(takenWith([], { distanceM: 0.25, minFocusM: 0.2 }).fault).toBeUndefined();
  expect(takenWith([], { distanceM: 0.15 }).fault).toBeUndefined();
  expect(takenWith([], { minFocusM: 0.2 }).fault).toBeUndefined();
});

it("the preview shows the newest photo, but a failure isn't hidden behind a finished one", () => {
  const of = (...signs: ("good" | "working" | "failed")[]) => shownShot(signs.map((sign, n) => ({ n, result: { sign, short: "", text: "" } })))?.n;
  expect(of()).toBeUndefined();
  expect(of("good", "working")).toBe(1);
  expect(of("failed", "working")).toBe(1);
  expect(of("failed", "good")).toBe(0);
  expect(of("good", "good")).toBe(1);
});

it("the saved photo corrects the first word, but only when it is clear", () => {
  const live = [off("shake"), off("blur"), off("level")];
  const after = (saved?: CheckAnswer) => afterSaving(live, saved).filter((a) => !a.ok).map((a) => a.id);
  expect(after()).toEqual(["shake", "blur", "level"]);
  expect(after({ id: "blur", ok: true })).toEqual(["shake", "blur", "level"]);
  expect(after({ id: "blur", ok: true, crisp: true })).toEqual(["shake", "level"]);
  expect(afterSaving([{ id: "blur", ok: true }], off("blur"))).toEqual([off("blur")]);
});

/** An item with fine lines on a plain table, at the checks' own size; `smear` averages that many pixels each way. */
function frame(smear = 0) {
  const width = 320, height = 240, at = (x: number, y: number) => (x < 80 || x >= 240 || y < 60 || y >= 180 ? 205 : (x >> 2) % 2 ^ (y >> 3) % 2 ? 40 : 150);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, n = 0;
    for (let v = -smear; v <= smear; v++) for (let u = -smear; u <= smear; u++) { sum += at(x + u, y + v); n++; }
    data.set([sum / n, sum / n, sum / n, 255], (y * width + x) * 4);
  }
  return { data, width, height };
}
const blurOf = (smear: number) => shotChecks().find((c) => c.id === "blur")!.run(frame(smear));

it("a blurred saved photo never gets a tick, however sharp the live view looked", () => {
  const live: CheckAnswer[] = [{ id: "blur", ok: true, crisp: true }, { id: "level", ok: true }];
  const done = photo({ cutoutRevision: 1, edgeCheck: edges(1, false) });
  expect(shotResult(done, takenWith(afterSaving(live, blurOf(6)), {}, "read"))).toMatchObject({ sign: "look", text: "Photo may be soft: retake?" });
  expect(shotResult(done, takenWith(afterSaving(live, blurOf(0)), {}, "read")).sign).toBe("good");
});

it("no tick before the saved photo was read, and none if it couldn't be", () => {
  const done = photo({ cutoutRevision: 1 });
  expect(shotResult(done, takenWith([])).sign).toBe("working");
  expect(shotResult(done, takenWith([], {}, "unread"))).toMatchObject({ sign: "plain", text: "Background removed" });
});

it("a late cutout result never hides what holds the next photo back; the photo just taken does, for a moment", () => {
  const taken = { text: "Photo taken", tone: "ready" as const }, late = { text: "Background removed", tone: "ready" as const, late: true };
  const working = { text: "Removing background…", tone: "hint" as const };
  const of = (more: Partial<Parameters<typeof bigLine>[0]>) => bigLine({ loud: false, ready: true, ...more })?.text;
  const blurry = { tip: "Hold still", loud: true, ready: false };
  expect(of({ said: taken, ...blurry })).toBe("Photo taken");
  expect(of({ said: late, ...blurry })).toBe("Hold still");
  expect(of({ said: late, tip: "More light" })).toBe("Background removed");
  expect(of({ working, ...blurry })).toBe("Hold still");
  expect(of({ working })).toBe("Removing background…");
  expect(of({})).toBe("Ready");
});

it("photos are opened one at a time, in order, and one that fails doesn't stop the next", async () => {
  const inTurn = oneAtATime(), order: number[] = [];
  let open = 0, most = 0;
  const jobs = [1, 2, 3].map((n) => inTurn(async () => {
    most = Math.max(most, ++open);
    await new Promise((r) => setTimeout(r, 4 - n));
    open--; order.push(n);
    if (n === 1) throw new Error("no memory");
    return n;
  }));
  expect((await Promise.allSettled(jobs)).map((j) => j.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
  expect([most, order]).toEqual([1, [1, 2, 3]]);
});

it("closer than the lens can focus, as measured: said before the photo, with no Ready and no Move closer", () => {
  const right: CheckAnswer[] = [{ id: "small", ok: true }, { id: "cut-off", ok: true }], small = [off("small", TIPS.small), right[1]];
  const of = (answers: CheckAnswer[], measured?: number, minFocus?: number) => {
    const near = nearCheck(measured, minFocus), all = near ? [near, ...answers] : answers, { tip, ready } = pickTip(all);
    return [labelsOf(all).find((l) => l.name === "Distance")!.mark, tip, ready];
  };
  expect(of(right, 0.12, 0.2)).toEqual(["fix", NEAR_TIP, false]);
  expect(of(small, 0.12, 0.2)).toEqual(["fix", NEAR_TIP, false]);
  expect(of([...right, off("shake"), off("blur")], 0.12, 0.2)[1]).toBe(NEAR_TIP);
  expect(of(right, 0.32, 0.2)).toEqual(["right", undefined, true]);
  expect(of(right, undefined, 0.2)).toEqual(["right", undefined, true]); // picked by hand, or not measured
  expect(of(right, 0.12)).toEqual(["right", undefined, true]); // the phone doesn't say how close it focuses
  expect(of(small, 0.12)).toEqual(["hint", TIPS.small, true]);
});

it("too close doesn't flicker at the limit, and the photo's own numbers have the last word", () => {
  expect([0.199, 0.2, 0.205, 0.211].map((m) => nearCheck(m, 0.2)?.ok)).toEqual([false, true, true, true]);
  expect([0.199, 0.2, 0.205, 0.211].map((m) => nearCheck(m, 0.2, true)?.ok)).toEqual([false, false, false, true]);
  const live = [off("near", NEAR_TIP), off("small", TIPS.small)], said = "Photo was too close to be sharp: move back and retake?";
  expect(takenWith(live, { distanceM: 0.12, minFocusM: 0.2 })).toMatchObject({ fault: { text: said }, notes: [said] });
  expect(takenWith(live)).toMatchObject({ fault: { text: said }, notes: [said] });
  expect(takenWith(live, { distanceM: 0.3, minFocusM: 0.2 })).toMatchObject({ fault: undefined, notes: [TIPS.small] });
});

it("too close goes by the running camera's closest focus, not the main lens's in the list", () => {
  const list = [{ kind: "wide", minFocusM: 0.2 }], running: Distance = { available: true, on: true, failed: false, metres: 0.22, minFocusM: 0.25 };
  expect(nearCheck(running.metres, running.minFocusM)?.ok).toBe(false);
  expect(nearCheck(running.metres, list[0].minFocusM)?.ok).toBe(true); // what the list's would have said
});

it("too close, then no reading: it stays a moment, and a new reading or LiDAR off decides at once", () => {
  const d = (metres?: number, on = true) => ({ on, metres, minFocusM: 0.2 }), near = nearAfter(undefined, d(0.12), 1000);
  expect(near).toEqual({ near: true, at: 1000 });
  const held = nearAfter(near, d(), 1250);
  expect(held?.near).toBe(true);
  expect(nearAfter(held, d(), 1000 + NEAR_HOLD_MS)).toBeUndefined(); // counted from the last reading
  expect(nearAfter(held, d(0.32), 1500)?.near).toBe(false);
  expect(nearAfter(held, d(undefined, false), 1500)).toBeUndefined();
  expect(nearAfter(held, undefined, 1500)).toBeUndefined();
  expect(nearAfter(nearAfter(undefined, d(0.32), 1000), d(), 1250)).toBeUndefined(); // far enough isn't held
});

const CUT_OFF = "Part of the item may be cut off: step back and take it again";

it("an item that runs out of the picture: said from the server's figure, and only from it", () => {
  const cut = (edgeContact?: number, more: Partial<StudioPhoto> = {}) => shotResult(photo({ cutoutRevision: 1, edgeContact, ...more }));
  expect(cut(0.33)).toMatchObject({ sign: "look", short: "Cut off?", text: CUT_OFF });
  expect(cut(0.15).text).toBe(CUT_OFF);
  expect(cut(0.05).sign).toBe("good");
  expect(cut(undefined).sign).toBe("good");
  // It says what helps, so it comes before the edges; still so once the seller has corrected the cutout
  expect(cut(0.33, { edgeCheck: edges(1) }).text).toBe(CUT_OFF);
  expect(cut(0.33, { cutoutRevision: 3 }).text).toBe(CUT_OFF);
  // No cutout, or the background kept: nothing to say about it
  expect(cut(0.33, { status: "removing" }).sign).toBe("working");
  expect(cut(0.33, { stopped: true }).sign).toBe("plain");
});

it("never \"Move closer\" for an item that doesn't fit; the live check's finding uses the same words", () => {
  const taken = takenWith([off("small", TIPS.small), off("dark", TIPS.dark)], {}, "read");
  expect(notesOf(photo({ cutoutRevision: 1, edgeContact: 0.33 }), taken, CUT_OFF)).toEqual([TIPS.dark]);
  expect(notesOf(photo({ cutoutRevision: 1, edgeContact: 0.05 }), taken, "")).toContain(TIPS.small);
  expect(notesOf(photo({ cutoutRevision: 1 }), taken, "")).toContain(TIPS.small);
  expect(notesOf(photo({ cutoutRevision: 1 }), taken, CUT_OFF)).toEqual([TIPS.dark]);
  expect(takenWith([off("cut-off")]).fault?.text).toBe(CUT_OFF);
  // The edges are still said, under it, but only about this cutout
  expect(notesOf(photo({ cutoutRevision: 1, edgeContact: 0.33, edgeCheck: edges(1) }), taken, CUT_OFF)).toEqual(["Edges may be wrong: take a look", TIPS.dark]);
  expect(notesOf(photo({ cutoutRevision: 2, edgeContact: 0.33, edgeCheck: edges(1) }), taken, CUT_OFF)).toEqual([TIPS.dark]);
});

it("a cut-off the camera saw itself never comes with Move closer, whatever the server measured", () => {
  const live = [off("cut-off", TIPS["cut-off"]), off("small", TIPS.small)];
  for (const edgeContact of [undefined, 0, 0.1])
    for (const answers of [live, [off("shake"), ...live]])
      expect(notesOf(photo({ cutoutRevision: 1, edgeContact }), takenWith(answers, {}, "read"), "")).not.toContain(TIPS.small);
});

it("an item on the box's line is a hint that never says Move closer, and the photo's own edge comes first", () => {
  const box = off("box", TIPS.box), small = off("small", TIPS.small), cut = off("cut-off", TIPS["cut-off"]);
  expect(takenWith([box, small])).toMatchObject({ fault: undefined, notes: [TIPS.box] });
  expect(takenWith([box, cut]).notes).toEqual([CUT_OFF]);
});

it("the server's word on the box: left out, cut or empty is a look, reached isn't, and only for the cutout that shows", () => {
  const at = (revision: number, more = {}) => photo({ cutoutRevision: 2, boxResult: { revision, touches: [], empty: false, ...more } });
  expect(shotResult(at(2, { touches: ["left"] })).sign).toBe("good"); // kept whole: nothing to say
  expect(shotResult(at(2, { left_out: true }))).toMatchObject({ sign: "look", text: "We left out something beside your item." });
  expect(shotResult(at(2, { left_out: true, cut: ["left"] }))).toMatchObject({ sign: "look", text: "We cut off something thin at the box, like a cable." });
  expect(shotResult(at(2, { empty: true }))).toMatchObject({ sign: "look", text: "We found no item in the box, so the box isn't used." });
  expect(shotResult(at(2)).sign).toBe("good");
  expect(shotResult(at(1, { cut: ["left"] })).sign).toBe("good");
});

it("a box the server couldn't use, or refused with the upload: said once, and the photo is fine", () => {
  const LINE = { sign: "look", text: "We couldn't use the box this time. Your photo is fine." };
  const failed = { touches: [], cut: [], left_out: false, empty: false, error: { code: "box_failed" } };
  expect(shotResult(photo({ cutoutRevision: 2, boxResult: { revision: 2, ...failed } }))).toMatchObject(LINE);
  expect(shotResult(photo({ cutoutRevision: 3, boxResult: { revision: 2, ...failed } })).sign).toBe("good");
  expect(shotResult(photo({ cutoutRevision: 1, boxRefused: true }))).toMatchObject(LINE);
  // A box set later on the photo's page worked
  expect(shotResult(photo({ cutoutRevision: 2, boxRefused: true, boxResult: { ...failed, revision: 2, error: null } })).sign).toBe("good");
});
