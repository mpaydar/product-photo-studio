import { expect, it } from "vitest";
import type { StudioPhoto } from "../../studio/photos";
import type { CheckAnswer } from "../checks";
import { shotChecks } from "../shotChecks";
import { bigLine } from "./appTip";
import { oneAtATime } from "./smallCopy";
import { afterSaving, shotResult, shownShot, takenWith } from "./shotResult";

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
