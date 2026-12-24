import { describe, expect, it } from "vitest";
import { change, startHistory, undo } from "../lib/history";
import { copyLook, DEFAULT_SHADOW, dropEmptyText, edit, editText, isBrushFull, keepLook, newEditState, newText, readEditState, withCutout, type EditState } from "./editState";

const full: EditState = {
  version: 1,
  source: { removeBackground: true, originalRevision: 2, cutoutRevision: 3 },
  orient: { rotate: 90, flip: true },
  crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 },
  brush: [{ mode: "erase", size: 0.05, points: [0.1, 0.2, 0.3, 0.4] }],
  background: { kind: "gradient", from: "#ffffff", to: "#336699", angle: 45 },
  subject: { mode: "manual", x: 0.4, y: 0.6, scale: 0.8 },
  adjust: { brightness: 0.2, contrast: -0.1 },
  shadow: DEFAULT_SHADOW,
  texts: [{ ...newText("Now $20"), id: "t1" }],
  output: { width: 1600, height: 1600 },
};

describe("saving and loading", () => {
  it("keeps every value", () => {
    expect(readEditState(JSON.parse(JSON.stringify(full)))).toEqual(full);
    for (const state of [newEditState(), newEditState(2)]) expect(readEditState(state)).toEqual(state);
  });

  it("turns damaged values into usable ones", () => {
    const state = readEditState({
      crop: { x: 0.9, width: 0.5, height: -3 },
      background: { kind: "color", color: "red; }" },
      subject: { scale: NaN, x: 99 },
      adjust: { brightness: "high", contrast: 7 },
      texts: [{ id: "a" }, null, { id: "b", text: "Hi", size: 40 }],
      output: { width: 1e9, height: 0 },
    });
    expect(state.crop).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.01 });
    expect(state.background).toEqual({ kind: "color", color: "#ffffff" });
    expect(state.subject).toEqual({ mode: "manual", x: 2, y: 0.5, scale: 1 });
    expect(state.adjust).toEqual({ brightness: 0, contrast: 1 });
    expect(state.texts).toHaveLength(1);
    expect(state.texts[0]).toMatchObject({ text: "Hi", size: 1 });
    expect(state.output).toEqual({ width: 5000, height: 1 });
    for (const nonsense of [null, 5, "x", []]) expect(readEditState(nonsense)).toEqual(newEditState());
  });

  it("refuses a state from a newer version instead of losing edits", () => {
    expect(() => readEditState({ ...full, version: 4 })).toThrow("newer version");
  });

  it("keeps covers as version 2, and version 1 without them, so older servers never get an unknown field", () => {
    expect(readEditState({ version: 1 })).not.toHaveProperty("covers");
    const covered = readEditState({ version: 1, covers: [{ x: 0.9, y: 0.1, width: 0.5, height: 0.2, color: "#ffffff" }] });
    expect(covered.version).toBe(2);
    // Cut at the photo's edge
    expect(covered.covers).toEqual([{ x: 0.9, y: 0.1, width: 0.1, height: 0.2, color: "#ffffff" }]);
    // Once version 2, always version 2, so the server can refuse a save that would lose covers
    expect(readEditState({ ...covered, covers: [] })).toMatchObject({ version: 2, covers: [] });
  });

  it("keeps mosaic covers as version 3, always, so an app that only knows solid ones can't save over them", () => {
    const mosaic = readEditState({ version: 2, covers: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05, color: "#14161a", style: "mosaic", line: 0.012 }] });
    expect(mosaic.version).toBe(3);
    expect(mosaic.covers).toEqual([{ x: 0.1, y: 0.2, width: 0.3, height: 0.05, color: "#14161a", style: "mosaic", line: 0.012 }]);
    expect(readEditState({ ...mosaic, covers: [] })).toMatchObject({ version: 3, covers: [] });
    // A solid cover stays as it was, without the version 3 fields
    expect(readEditState({ version: 2, covers: [{ x: 0, y: 0, width: 0.1, height: 0.1 }] }).version).toBe(2);
  });

  it("drops empty covers and unknown inks", () => {
    const state = readEditState({ version: 2, covers: [{ x: 0.1, y: 0.1, width: 0, height: 0.2 }, { x: 0, y: 0, width: 0.1, height: 0.1, color: "red" }] });
    expect(state.covers).toEqual([{ x: 0, y: 0, width: 0.1, height: 0.1, color: "#14161a" }]);
  });
});

describe("editing", () => {
  it("never changes the state it was given", () => {
    const before = JSON.stringify(full);
    edit(full, { shadow: null, background: { kind: "image", imageId: "abc" } });
    editText(full, "t1", { text: "Sold" });
    expect(JSON.stringify(full)).toBe(before);
  });

  it("returns the same state when nothing changed", () => {
    expect(edit(full, { subject: { ...full.subject } })).toBe(full);
    expect(edit(full, { background: { kind: "gradient", from: "#FFFFFF", to: "#336699", angle: 405 } })).toBe(full);
    expect(editText(full, "missing", { text: "x" })).toBe(full);
  });

  it("switches background removal off and on without losing anything", () => {
    const off = edit(full, { source: { ...full.source, removeBackground: false } });
    expect(off.source).toEqual({ removeBackground: false, originalRevision: 2, cutoutRevision: 3 });
    expect(off.background).toEqual(full.background);
    expect(edit(off, { source: { ...off.source, removeBackground: true } })).toEqual(full);
  });

  it("can't use a cutout before there is one", () => {
    const state = newEditState();
    expect(edit(state, { source: { removeBackground: true, originalRevision: null, cutoutRevision: null } })).toBe(state);
    expect(withCutout(state, 1).source).toEqual({ removeBackground: true, originalRevision: null, cutoutRevision: 1 });
  });

  it("goes back to the earlier cutout when a repair is undone", () => {
    const h = change(startHistory(full), withCutout(full, 4));
    expect(h.present.source.cutoutRevision).toBe(4);
    expect(undo(h).present.source.cutoutRevision).toBe(3);
  });
});

describe("texts", () => {
  it("limits how many there are and how long", () => {
    const texts = Array.from({ length: 30 }, (_, i) => ({ ...newText("x".repeat(900)), id: `${i}` }));
    const state = edit(newEditState(), { texts });
    expect(state.texts).toHaveLength(20);
    expect(state.texts[0].text).toHaveLength(500);
  });

  it("keeps chosen line breaks, unless they no longer match the text", () => {
    const wrapped = { ...newText("Big winter sale"), id: "t", lines: ["Big winter", "sale"] };
    const state = edit(newEditState(), { texts: [wrapped] });
    expect(state.texts[0].lines).toEqual(["Big winter", "sale"]);
    expect(editText(state, "t", { text: "Sold" }).texts[0].lines).toEqual(["Sold"]);
  });
});

describe("copyLook", () => {
  const fit = edit(full, { subject: { mode: "fit", padding: 0.1 } });
  const other = edit(newEditState(7), { orient: { rotate: 180, flip: false }, crop: { x: 0, y: 0, width: 0.5, height: 1 } });

  it("copies the look but not the photo's own pixels, turning or crop", () => {
    const copy = copyLook(fit, other);
    expect(copy).toMatchObject({ background: full.background, shadow: full.shadow, output: full.output, subject: fit.subject });
    expect(copy).toMatchObject({ source: other.source, orient: other.orient, crop: other.crop, texts: [] });
    expect(copyLook(fit, other, true).texts).toEqual(full.texts);
  });

  it("leaves a manual position behind", () => {
    expect(copyLook(full, other).subject).toEqual(other.subject);
  });
});

describe("brush strokes", () => {
  it("keeps strokes through other edits and drops unusable ones", () => {
    expect(edit(full, { shadow: null }).brush).toBe(full.brush);
    const brush = [{ mode: "erase", size: 1, points: [0.123456, 0] }, { mode: "erase", points: [1] }, { mode: "x", points: [0, 0] }];
    expect(readEditState({ brush }).brush).toEqual([{ mode: "erase", size: 1, points: [0.1235, 0] }]);
  });

  it("have a limit for all strokes together", () => {
    const stroke = { mode: "erase" as const, size: 0.1, points: Array.from({ length: 4000 }, () => 0.5) };
    expect(isBrushFull(Array.from({ length: 9 }, () => stroke))).toBe(false);
    expect(isBrushFull(Array.from({ length: 10 }, () => stroke))).toBe(true);
    expect(readEditState({ brush: Array.from({ length: 12 }, () => stroke) }).brush).toHaveLength(10);
  });

  it("aren't copied to other photos", () => {
    expect(copyLook(full, newEditState()).brush).toEqual([]);
  });
});

describe("keepLook", () => {
  it("keeps the look and drops what fitted the old pixels, as the server does", () => {
    const before = readEditState({
      ...newEditState(42),
      orient: { rotate: 90, flip: true },
      crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
      background: { kind: "color", color: "#123456" },
      subject: { mode: "manual", x: 0.3, y: 0.4, scale: 2 },
      covers: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.2, kind: "blur" }],
    });
    const { state, coversDropped } = keepLook(before);
    expect(coversDropped).toBe(before.covers?.length ?? 0);
    expect(state.orient).toEqual({ rotate: 0, flip: false });
    expect(state.crop).toEqual({ x: 0, y: 0, width: 1, height: 1 });
    // Shown whole until the new cutout arrives, which turns removal back on (withCutout)
    expect(state.source).toEqual({ removeBackground: false, originalRevision: null, cutoutRevision: null });
    expect(state.background).toEqual(before.background);
    expect(state.subject.mode).toBe("fit");
    expect(state.brush).toEqual([]);
    if (before.covers?.length) expect(state.covers).toEqual([]);
  });
});

describe("an empty text", () => {
  it("leaves no layer and no step when nothing was typed", async () => {
    const { change, startHistory } = await import("../lib/history");
    const start = startHistory(newEditState());
    const text = newText("");
    const added = change(start, edit(start.present, { texts: [text] }), `text-${text.id}`);
    const gone = dropEmptyText(added, text.id);
    expect(gone.present).toBe(start.present);
    expect(gone.past).toHaveLength(0);
    // typed: the add and the typing are one step, and the text stays
    const typed = change(added, editText(added.present, text.id, { text: "Hi" }), `text-${text.id}`);
    expect(typed.past).toHaveLength(1);
    expect(dropEmptyText(typed, text.id)).toBe(typed);
  });
});

describe("keepCovers: a drag never drops a serial cover that landed mid-drag", () => {
  it("the read lands mid-drag: the drag's next move keeps the cover", async () => {
    const { keepCovers, editText, newText } = await import("./editState");
    const label = newText("Like new");
    const atPointerDown = edit(newEditState(), { texts: [label] });
    // The text read lands while the finger is still down
    const covered = edit(atPointerDown, { covers: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05, color: "#14161a" }] });
    // The drag works from the state at pointer-down
    const moved = editText(atPointerDown, label.id, { x: 0.6, y: 0.7 });
    expect(moved.covers ?? []).toHaveLength(0);
    const kept = keepCovers(moved, covered);
    expect(kept.covers).toEqual(covered.covers);
    expect(kept.version).toBe(covered.version);
    expect(kept.texts[0]).toMatchObject({ x: 0.6, y: 0.7 });
    // Nothing to keep: the same edit back
    expect(keepCovers(moved, moved)).toBe(moved);
  });
});
