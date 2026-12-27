import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { newEditState } from "../../editor/editState";
import { setSavedEdit } from "../../studio/edits";
import type { StudioPhoto } from "../../studio/photos";
import { readDepth } from "./depth";
import { ShotLabel } from "./ShotLabel";
import { shotOf, useShots } from "./shots";

const photo = (more: Partial<StudioPhoto> = {}): StudioPhoto => ({ key: "k", name: "a.jpg", imageId: "img", status: "ready", cutoutRevision: 4, ...more });
const html = (p: StudioPhoto) => renderToStaticMarkup(<ShotLabel photo={p} />);
const words = (p: StudioPhoto) => [...html(p).matchAll(/>([^<>]+)</g)].map((m) => m[1]);
const showing = (cutout: number | null, removeBackground = true) => {
  const state = newEditState(cutout ?? undefined);
  setSavedEdit("k", { ...state, source: { ...state.source, cutoutRevision: cutout, removeBackground } }, 1);
};
const TODAY = '<span data-shot-label="true" class="block text-xs text-muted tabular-nums">32 cm measured · 1x</span>';

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  // React's server renderer reads the store's first state
  useShots.getInitialState().shots.img = shotOf({ meta: { source: "native", distanceM: 0.32, lidar: true, zoom: 1 }, width: 3, height: 4 }, undefined, new Date(0));
});
afterEach(() => {
  delete useShots.getInitialState().shots.img;
  vi.unstubAllGlobals();
});

describe("which way made the cutout, beside a trial photo", () => {
  it.each([["used", "depth edge"], ["not_used", "depth saved, usual edge"], ["none", "no depth"]])("%s: %s", (word, says) => {
    expect(words(photo({ depth: readDepth({ 4: word }) }))).toEqual(["32 cm measured · 1x", says]);
  });
  it("a server that knows no depth: exactly today's label", () => {
    expect(html(photo({ depth: readDepth(undefined) }))).toBe(TODAY);
  });
  it("a photo that isn't from the trial's camera has no label at all", () => {
    expect(html(photo({ imageId: "other", depth: readDepth({ 4: "used" }) }))).toBe("");
  });
  it("is about the cutout that shows: after an Undo the older one's word", () => {
    const depth = readDepth({ 4: "not_used", 7: "used" });
    showing(7);
    expect(words(photo({ cutoutRevision: 7, depth }))).toContain("depth edge");
    showing(4);
    expect(words(photo({ cutoutRevision: 7, depth }))).toContain("depth saved, usual edge");
  });
  it("after a retake the edit names no cutout yet: the new photo's word", () => {
    showing(null);
    expect(words(photo({ cutoutRevision: 9, depth: readDepth({ 4: "used", 9: "none" }) }))).toContain("no depth");
  });
  it("says nothing where it isn't known: no cutout yet, a version without a word, a word it doesn't know, the background kept", () => {
    const plain = (p: StudioPhoto) => expect(html(p)).toBe(TODAY);
    plain(photo({ cutoutRevision: undefined, depth: readDepth({}) }));
    plain(photo({ cutoutRevision: 5, depth: readDepth({ 4: "used" }) }));
    plain(photo({ depth: readDepth({ 4: "maybe" }) }));
    plain(photo({ stopped: true, depth: readDepth({ 4: "used" }) }));
    showing(4, false);
    plain(photo({ depth: readDepth({ 4: "used" }) }));
  });
});
