import { describe, expect, it, beforeEach, vi } from "vitest";
import { edit, newEditState } from "../editor/editState";
import { fromServer, meetServer, retakenOnServer } from "./retaken";
import { serialsOf } from "./serials";
import { freshenEdits } from "./freshen";
import { localEdit, setSavedEdit } from "../studio/edits";
import type { PictureState } from "./pictureState";

const old = { x: 0.3, y: 0.4, width: 0.2, height: 0.05, color: "#14161a" as const };
const cut = (rev: number | null, covers = [old]) => edit(newEditState(2), { covers, source: { removeBackground: true, originalRevision: null, cutoutRevision: rev } });
const layer = (id: string, imageId: string, e = newEditState(2)) => ({ id, photo: { imageId, batchId: null }, edit: e, frame: { x: 0, y: 0, width: 1, height: 1 } });
const picture = (...layers: ReturnType<typeof layer>[]) => ({ layers, design: {} }) as unknown as PictureState;

describe("a photo retaken on another device, seen when a collage opens here (the device-B leak)", () => {
  it("finds the layers the server reset: their source has no cutout at all", () => {
    const raw = { layers: [{ id: "a", edit: { source: { removeBackground: true } } }, { id: "b", edit: { source: { removeBackground: true, cutoutRevision: 2, originalRevision: null } } }] };
    expect([...retakenOnServer(raw)]).toEqual(["a"]);
    expect(retakenOnServer(null).size).toBe(0);
  });
  it("unchanged here: the server's copy whole, the old cover gone, and the layer read again before saving", () => {
    const here = picture(layer("a", "laptop", cut(5)), layer("b", "phones", cut(3, [])));
    const server = picture(layer("a", "laptop", cut(null, [])), layer("b", "phones", cut(3, [])));
    const { picture: p, retaken } = fromServer(here, server, new Set(["a"]), false);
    expect(retaken).toEqual(["a"]);
    expect(p.layers[0].edit.covers ?? []).toEqual([]);
    expect(p.layers[0].edit.source.cutoutRevision).toBeNull();
    expect(serialsOf(p).waiting).toEqual(["a"]);
  });
  it("changed here too: the retaken layer is the server's, the others stay as they are here", () => {
    const mine = edit(newEditState(2), { covers: [{ ...old, x: 0.7 }] });
    const here = picture(layer("a", "laptop", cut(5)), layer("b", "phones", mine));
    const server = picture(layer("a", "laptop", cut(null, [])), layer("b", "phones", newEditState(2)));
    // No server marker: a cut layer whose cutout the server no longer has counts as retaken
    const { picture: p, retaken } = fromServer(here, server, new Set(), true);
    expect(retaken).toEqual(["a"]);
    expect(p.layers[0].edit.covers ?? []).toEqual([]);
    expect(p.layers[1].edit).toBe(mine);
    expect(serialsOf(p).waiting).toEqual(["a"]);
  });
  it("nothing retaken: changed here wins, nothing read again", () => {
    const here = picture(layer("a", "laptop", cut(5)));
    const server = picture(layer("a", "laptop", cut(5, [])));
    const { picture: p, retaken } = fromServer(here, server, new Set(), true);
    expect(retaken).toEqual([]);
    expect(p.layers[0].edit.covers).toEqual([old]);
    expect(serialsOf(p).waiting).toEqual([]);
  });
});

describe("each photo's newest edit before a collage opens", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  const at = (rev: number, covers = [old]) => edit(newEditState(2), { covers, source: { removeBackground: false, originalRevision: rev, cutoutRevision: null } });
  it("this browser's copy of the old photo gives way to the new one's, and the photo is named as retaken", async () => {
    setSavedEdit("k1", at(1), 4);
    const retaken = await freshenEdits([{ key: "k1", imageId: "i1" }], async () => ({ revision: 5, state: at(2, []) }));
    expect(retaken).toEqual(["k1"]);
    expect(localEdit("k1")?.state.covers ?? []).toEqual([]);
  });
  it("even unsent: a retake wins, as in the editor; the same photo's unsent edit stays", async () => {
    setSavedEdit("k1", at(1), 4, true);
    expect(await freshenEdits([{ key: "k1", imageId: "i1" }], async () => ({ revision: 5, state: at(2, []) }))).toEqual(["k1"]);
    setSavedEdit("k2", at(2), 4, true);
    expect(await freshenEdits([{ key: "k2", imageId: "i2" }], async () => ({ revision: 5, state: at(2, []) }))).toEqual([]);
    expect(localEdit("k2")?.state.covers).toEqual([old]);
  });
  it("a server that can't be asked keeps this browser's copy", async () => {
    setSavedEdit("k1", at(1), 4);
    expect(await freshenEdits([{ key: "k1", imageId: "i1" }], async () => { throw new Error("offline"); })).toEqual([]);
    expect(localEdit("k1")?.state.covers).toEqual([old]);
  });
});

describe("meeting the server's newer copy with changes here (the Mac review's A and B)", () => {
  const mine = { ...old, x: 0.7 }, theirs = { ...old, x: 0.1, y: 0.8 };
  it("a part hidden on the other device stays hidden, with what was changed here", () => {
    const here = picture(layer("a", "laptop", cut(5, [mine])));
    const server = picture(layer("a", "laptop", cut(5, [theirs])));
    const { picture: p, retaken } = meetServer(here, { layers: [] }, server, true);
    expect(retaken).toEqual([]);
    expect(p.layers[0].edit.covers).toEqual(expect.arrayContaining([mine, theirs]));
    expect(serialsOf(p).unchecked).toEqual([]);
  });
  it("unchanged here: the server's copy whole", () => {
    const server = picture(layer("a", "laptop", cut(5, [theirs])));
    expect(meetServer(picture(layer("a", "laptop", cut(5, [mine]))), { layers: [] }, server, false).picture.layers[0].edit.covers).toEqual([theirs]);
  });
  it("too many for one layer: this device's covers stay, and Save waits for the seller to look", () => {
    const many = (n: number, y: number) => Array.from({ length: n }, (_, i) => ({ ...old, x: i * 0.04, y }));
    const here = picture(layer("a", "laptop", cut(5, many(15, 0.1))));
    const server = picture(layer("a", "laptop", cut(5, many(10, 0.8))));
    const { picture: p } = meetServer(here, { layers: [] }, server, true);
    expect(p.layers[0].edit.covers).toEqual(here.layers[0].edit.covers);
    expect(serialsOf(p).unchecked).toEqual(["a"]);
  });
  it("retaken there: the layer is the server's, read again, and meeting it twice changes nothing more", () => {
    const here = picture(layer("a", "laptop", cut(5, [mine])));
    const server = picture(layer("a", "laptop", cut(null, [])));
    const raw = { layers: [{ id: "a", edit: { source: { removeBackground: true } } }] };
    const once = meetServer(here, raw, server, true).picture;
    expect(once.layers[0].edit.covers ?? []).toEqual([]);
    expect(serialsOf(once).waiting).toEqual(["a"]);
    expect(JSON.stringify(meetServer(once, raw, server, true).picture)).toBe(JSON.stringify(once));
  });
});
