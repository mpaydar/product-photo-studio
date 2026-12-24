import { describe, expect, it } from "vitest";
import { edit, MAX_COVERS, newEditState, readEditState } from "../editor/editState";
import { autoCovers, coveredLine, coversOnPhoto, coveredWhole, hideAgain, HIDE_SAID, screenCovers, screenHasText, unreadLabel, waitText, withCovers, withoutCovers, type TextRead } from "./textRead";

const photo = { width: 1000, height: 500 };
const read: TextRead = {
  status: "done",
  cover: [
    { id: "c1", kind: "serial", conf: "high", apply: true, box: [100, 100, 300, 120], line_height: 20 },
    { id: "c2", kind: "serial-like", conf: "medium", apply: false, box: [500, 100, 600, 120], line_height: 20 },
    { id: "c3", kind: "name", conf: "high", apply: true, box: [100, 300, 200, 320], line_height: 20 },
  ],
};

describe("text found on a photo", () => {
  it("covers what the server says to, as mosaics in photo fractions, once", () => {
    const auto = autoCovers(read, photo, new Set());
    expect(auto.ids).toEqual(["c1", "c3"]);
    expect(auto.covers[0]).toEqual({ x: 0.1, y: 0.2, width: 0.2, height: 0.04, color: "#14161a", style: "mosaic", line: 0.04 });
    // Applied before (and maybe shown again by the seller since): not again
    expect(autoCovers(read, photo, new Set(["c1", "c3"])).covers).toEqual([]);
    // Hide serials: what's only offered is covered too
    expect(autoCovers(read, photo, new Set(["c1", "c3"]), true).ids).toEqual(["c2"]);
  });
  it("a medium find covered by Hide serials is on the photo, with no crash (and Show can take it off)", () => {
    const found = read.cover!;
    const hidden = { covers: autoCovers(read, photo, new Set(["c1", "c3"]), true).covers };
    // Saved like this, it opens again: the same state and memory, read back
    expect(coversOnPhoto(found, photo, JSON.parse(JSON.stringify(hidden))).map((c) => c.id)).toEqual(["c2"]);
    const all = { covers: autoCovers(read, photo, new Set(), true).covers };
    expect(coversOnPhoto(found, photo, all).map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    // What Show takes away: every cover on the photo, the medium one included
    const back = withoutCovers(edit(newEditState(1), all), autoCovers({ status: "done", cover: coversOnPhoto(found, photo, all) }, photo, new Set(), true).covers);
    expect(back.covers ?? []).toEqual([]);
    expect(coversOnPhoto(found, photo, {})).toEqual([]);
  });
  it("Hide serials after Show covers it again, also after a reload, and always says something", () => {
    // Applied automatically, then shown by the seller: nothing on the photo, but applied in memory
    const covered = edit(newEditState(1), { covers: autoCovers(read, photo, new Set()).covers });
    const shown = withoutCovers(covered, autoCovers(read, photo, new Set()).covers);
    // A reload: the same state, read back
    const reloaded = JSON.parse(JSON.stringify(shown));
    for (const state of [shown, reloaded]) {
      const again = hideAgain(read, photo, state);
      expect(again.ids).toEqual(["c1", "c2", "c3"]);
      expect(again.said).toBe("hidden");
      expect(coversOnPhoto(read.cover!, photo, withCovers(state, again.covers)!).map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    }
    // Everything already on: not twice, and it says so
    const all = edit(newEditState(1), { covers: autoCovers(read, photo, new Set(), true).covers });
    expect(hideAgain(read, photo, all)).toMatchObject({ ids: [], said: "already" });
    // Only the one shown again comes back
    const one = withoutCovers(all, autoCovers({ status: "done", cover: [read.cover![1]] }, photo, new Set(), true).covers);
    expect(hideAgain(read, photo, one).ids).toEqual(["c2"]);
    expect(hideAgain({ status: "done", cover: [] }, photo, {})).toMatchObject({ ids: [], said: "none" });
    expect(HIDE_SAID.none).toBe("No serial numbers found.");
  });
  it("skips a find that makes no cover, rather than crashing", () => {
    const odd = [{ id: "x", kind: "serial-like", conf: "medium", apply: false, box: [0, 0, 0, 0], line_height: 0 }] as never;
    expect(() => coversOnPhoto(odd, photo, { covers: [{ x: 0, y: 0, width: 0 }] })).not.toThrow();
  });
  it("blurs each screen line as the server boxed it (already padded)", () => {
    const lines = screenCovers({ status: "done", screen: [{ box: [100, 100, 300, 120], conf: 0.9, line_height: 20 }] }, photo);
    expect(lines[0]).toMatchObject({ x: 0.1, y: 0.2, width: 0.2, height: 0.04, style: "mosaic", line: 0.04 });
  });
  it("goes by the server's summary when it has one", () => {
    expect(screenHasText({ status: "done", summary: { lines: 5, personal: false } })).toBe(true);
    expect(screenHasText({ status: "done", summary: { lines: 1, personal: false }, cover: read.cover })).toBe(false);
    expect(screenHasText({ status: "done", summary: { lines: 0, personal: true } })).toBe(true);
    // A read stored before the summary existed: by the covers
    expect(screenHasText({ status: "done", summary: null, unread: [], cover: read.cover })).toBe(true);
  });
  it("points Look now at the largest label read too poorly", () => {
    const t: TextRead = { status: "done", unread: [{ box: [0, 0, 100, 50], lines: 2 }, { box: [500, 250, 900, 450], lines: 4 }, { box: [0, 0, 999, 499], lines: 1 }] };
    expect(unreadLabel(t, photo)).toEqual([[0.5, 0.5], [0.9, 0.9]]);
    expect(unreadLabel({ status: "done", unread: [] }, photo)).toBeUndefined();
  });
  it("says the screen can be read for personal lines or several lines", () => {
    expect(screenHasText(read)).toBe(true);
    expect(screenHasText({ status: "done", cover: [read.cover![0]] })).toBe(false);
    const line = { box: [0, 0, 1, 1] as [number, number, number, number], conf: 0.9, line_height: 10 };
    expect(screenHasText({ status: "done", screen: [line, line, line] })).toBe(true);
  });
  it("names what was covered", () => {
    expect(coveredLine(["serial"])).toBe("Serial covered");
    expect(coveredLine(["serial", "name"])).toBe("Serial and device name covered");
    expect(coveredLine(["serial", "serial-like", "imei", "barcode"])).toBe("Serial, IMEI and barcode covered");
    expect(coveredLine(["serial", "contact", "imei"])).toBe("Serial, contact details and IMEI covered");
  });
  it("adds and takes away only its own covers, keeping the seller's", () => {
    const own = { x: 0.5, y: 0.5, width: 0.1, height: 0.1, color: "#ffffff" as const };
    const start = withCovers(newEditState(1), [own])!;
    const auto = autoCovers(read, photo, new Set()).covers;
    const covered = withCovers(start, auto)!;
    expect(covered.version).toBe(3);
    expect(covered.covers).toHaveLength(3);
    expect(withoutCovers(covered, auto).covers).toEqual([own]);
  });
});

describe("how long a read has left", () => {
  it("rounds up to 5 s under a minute, then minutes, and says when it's past the estimate", () => {
    expect(waitText(28)).toBe("about 30 s");
    expect(waitText(30)).toBe("about 30 s");
    expect(waitText(1)).toBe("about 5 s");
    expect(waitText(54)).toBe("about 55 s");
    expect(waitText(60)).toBe("about a minute");
    expect(waitText(89)).toBe("about a minute");
    expect(waitText(150)).toBe("about 3 min");
    expect(waitText(0)).toBe("taking a little longer");
    expect(waitText(-4)).toBe("taking a little longer");
    expect(waitText(Number.NaN)).toBe("taking a little longer");
  });
});

describe("more parts found than a photo can hide (live privacy fix)", () => {
  const box = (i: number) => ({ x: (i % 5) * 0.2, y: Math.floor(i / 5) * 0.2, width: 0.1, height: 0.05, color: "#14161a" as const });
  it("21 finds: none added, never the first 20 alone", () => {
    const many = Array.from({ length: 21 }, (_, i) => box(i));
    expect(withCovers(newEditState(1), many)).toBeUndefined();
  });
  it("20 fit, and stay 20 when the edit is read again", () => {
    const twenty = withCovers(newEditState(1), Array.from({ length: MAX_COVERS }, (_, i) => box(i)))!;
    expect(twenty.covers).toHaveLength(20);
    expect(readEditState(JSON.parse(JSON.stringify(twenty))).covers).toHaveLength(20);
  });
  it("the seller's own 19 plus 2 found: none of the 2 added", () => {
    const own = withCovers(newEditState(1), Array.from({ length: 19 }, (_, i) => box(i)))!;
    expect(withCovers(own, [box(19), box(20)])).toBeUndefined();
  });
});

it("a find counts as hidden only when one cover hides it whole: flatter or beside it, it still gets its own", () => {
  const [cover] = autoCovers(read, photo, new Set()).covers;
  const on = (c: object) => coveredWhole(read.cover!, photo, { covers: [{ ...cover, ...c }] });
  expect(on({})).toEqual(["c1"]);
  expect(on({ height: cover.height / 2 })).toEqual([]);
  expect(on({ x: cover.x + 0.01 })).toEqual([]);
  // The seller's own larger one
  expect(on({ x: 0, y: 0, width: 0.5, height: 0.5 })).toEqual(["c1"]);
});
