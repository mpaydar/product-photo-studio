import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edit, readEditState, type Cover } from "../editor/editState";
import { change as step, mapHistory, startHistory, type History } from "../lib/history";
import { newCollage } from "./build";
import type { PictureState } from "./pictureState";

/**
 * Two findings from reading frontend/collage-sync e7c6aa7, as tests. `screen` stands for CollageScreen: its three
 * effects (saved as it changes; `merged`; "a cutout that arrives") are copied from there, the store is the real one.
 */
type Store = typeof import("./collages");
let storage: Record<string, string>, server: { revision: number; state: unknown }, puts: PictureState[];
/** Every tab hears what another one stored. */
let tabs: ((e: { key: string }) => void)[][];
const ID = "s1", KEY = "studio.collages";
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r)); };

beforeEach(() => {
  storage = {}; puts = []; tabs = [];
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage[k] ?? null, setItem: (k: string, v: string) => { storage[k] = v; }, removeItem: (k: string) => delete storage[k] });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: { method?: string; body?: string }) => {
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (init?.method !== "PUT") return answer({ id: ID, ...server });
    const body = JSON.parse(init.body!);
    if (body.base_revision !== server.revision) return answer({ error: { code: "edit_conflict", message: "Changed elsewhere." } }, 409);
    puts.push(body.state);
    server = { revision: server.revision + 1, state: body.state };
    return answer({ id: ID, revision: server.revision });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const openTab = async (): Promise<Store> => {
  const heard: (typeof tabs)[number] = [];
  tabs.push(heard);
  vi.stubGlobal("window", { addEventListener: (name: string, f: (e: { key: string }) => void) => { if (name === "storage") heard.push(f); } });
  vi.resetModules();
  return import("./collages");
};
const tellOthers = (from: number) => tabs.forEach((heard, i) => i !== from && heard.forEach((f) => f({ key: KEY })));

async function screen(store: Store, key: string, cutoutOf: () => number | undefined) {
  // The screen's own steps, as CollageScreen runs them (openScreen.ts)
  const { syncScreen, freshRevision } = await import("./openScreen");
  const { withArrivedCutouts } = await import("./arrived");
  const me = () => store.useCollages.getState().collages.find((c) => c.key === key)!;
  let h: History<PictureState> = startHistory(me().picture!);
  const seen = { written: JSON.stringify(h.present) };
  const effects = () => {
    const { history, write } = syncScreen(h, me(), seen);
    h = history;
    if (write) store.useCollages.getState().update(key, write);
  };
  return {
    effects,
    /** The photo list changed (a new thumbnail, say). */
    photosChanged: () => {
      h = mapHistory(h, (p) => withArrivedCutouts(p, (key) => (key === "a" ? freshRevision({ imageId: "a", cutoutRevision: cutoutOf() }, me().stale) : undefined)));
      effects();
    },
    /** The seller hides a part of the first photo here. */
    hide: (c: Cover) => { h = step(h, { ...h.present, layers: h.present.layers.map((l, i) => (i === 0 ? { ...l, edit: edit(readEditState(l.edit), { covers: [...(readEditState(l.edit).covers ?? []), c] }) } : l)) } as PictureState); effects(); },
    /** The seller changes something. */
    change: (color: string) => { h = step(h, { ...h.present, background: { kind: "color", color } } as PictureState); effects(); },
    save: async () => { await store.useCollages.getState().sync(key); effects(); await store.useCollages.getState().sync(key); await settle(); },
    first: () => h.present.layers[0],
  };
}

const cover: Cover = { x: 0.3, y: 0.4, width: 0.4, height: 0.2, color: "#14161a" };
const collage = () => {
  const p = newCollage(["a", "b"].map((k) => ({ key: k, imageId: k, width: 800, height: 600, cutoutRevision: 5, editRevision: 0, covers: [], screenshot: false })) as never);
  return { ...p, design: { ...(p.design as object), serials: {} } } as PictureState;
};
const put = (p: PictureState) => { storage[KEY] = JSON.stringify([{ key: "k", picture: p, serverId: ID, revision: 1, updatedAt: 1 }]); server = { revision: 1, state: JSON.parse(JSON.stringify(p)) }; };
const covers = (p: unknown) => readEditState((p as PictureState).layers[0].edit).covers?.length ?? 0;

it("the stand-in works: one tab keeps what another device hid, also after its next change", async () => {
  put(collage());
  const a = await screen(await openTab(), "k", () => 5);
  (server.state as PictureState).layers[0].edit = edit(readEditState((server.state as PictureState).layers[0].edit), { covers: [cover] });
  server.revision = 2;
  a.change("#111111"); await a.save();
  a.change("#222222"); await a.save();
  expect(puts.length).toBe(2);
  expect(covers(server.state)).toBe(1);
});

it("FINDING 1: a second tab with the same collage open never writes its older copy back over what another device hid", async () => {
  put(collage());
  const a = await screen(await openTab(), "k", () => 5);
  const b = await screen(await openTab(), "k", () => 5);
  (server.state as PictureState).layers[0].edit = edit(readEditState((server.state as PictureState).layers[0].edit), { covers: [cover] });
  server.revision = 2;
  a.change("#111111"); await a.save();
  expect(covers(server.state)).toBe(1);
  tellOthers(0);
  b.change("#222222"); await b.save();
  expect(covers(server.state), "still hidden after the other tab's next change").toBe(1);
});

it("FINDING 4: retaken on another device and met by a refused save: the old photo's cutout never comes onto the new photo", async () => {
  put(collage());
  // The photo list isn't told by send(), so it still has the old photo's cutout, 5
  const a = await screen(await openTab(), "k", () => 5);
  (server.state as { layers: { edit: { source: unknown } }[] }).layers[0].edit.source = { removeBackground: true };
  server.revision = 2;
  a.change("#111111"); await a.save();
  expect(a.first().edit.source.cutoutRevision, "the new photo has no cutout yet").toBeNull();
  a.photosChanged(); await a.save();
  expect(a.first().edit.source.cutoutRevision, "and still none of the old photo's").toBeNull();
  expect((server.state as PictureState).layers[0].edit.source.cutoutRevision ?? null).toBeNull();
});

it("FINDING 5: refused twice in a row, it reloads, meets and sends again; refused every time, the seller is told", async () => {
  put(collage());
  const store = await openTab();
  const a = await screen(store, "k", () => 5);
  const hide = () => { (server.state as PictureState).layers[0].edit = edit(readEditState((server.state as PictureState).layers[0].edit), { covers: [cover] }); };
  // Another device saves again between this one's reload and its send, once
  let busy = 2;
  const real = fetch as unknown as (u: string, i?: { method?: string }) => Promise<Response>;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "PUT" && busy-- > 0) server.revision++;
    return real(url, init);
  }));
  hide(); server.revision = 2;
  a.change("#111111"); await a.save();
  expect(puts.length, "sent after meeting twice").toBe(1);
  expect(covers(server.state)).toBe(1);
  expect(store.useCollages.getState().collages[0].serverProblem).toBeUndefined();
  // Refused every time
  busy = 99;
  a.change("#222222"); await a.save();
  expect(puts.length).toBe(1);
  // Never a final refusal: this device's change stays unsent (no refresh replaces it), and the screen says why
  const c = store.useCollages.getState().collages[0];
  expect(c.keptChanging).toBe(store.KEPT_CHANGING);
  expect(c.unsent).toBe(true);
  expect(c.serverProblem).toBeUndefined();
  // The other device stops: the next change here is saved, with what was hidden there, and the note goes
  busy = 0;
  a.change("#333333"); await a.save();
  expect(puts.length).toBe(2);
  expect(covers(server.state)).toBe(1);
  expect(store.useCollages.getState().collages[0].keptChanging).toBeUndefined();
});

it("retaken on another device, met here, then undone there while this one has changes of its own: the earlier cutout comes back", async () => {
  put(collage());
  const before = JSON.parse(JSON.stringify((server.state as PictureState).layers[0].edit));
  let list: number | undefined = 5;
  const a = await screen(await openTab(), "k", () => list);
  (server.state as { layers: { edit: { source: unknown } }[] }).layers[0].edit.source = { removeBackground: true };
  server.revision++;
  list = undefined;
  a.change("#111111"); await a.save();
  expect(a.first().edit.source.cutoutRevision).toBeNull();
  // The server puts the layer back as it was; the photo list has the earlier cutout again
  (server.state as PictureState).layers[0].edit = before;
  server.revision++;
  list = 5;
  a.change("#222222"); await a.save();
  a.photosChanged(); await a.save();
  expect(a.first().edit.source.cutoutRevision).toBe(5);
});

it("409 picture_changed (#182): reloaded and met like edit_conflict; the old photo's hidden part never goes onto the new one", async () => {
  const p = collage();
  p.layers[0].edit = edit(readEditState(p.layers[0].edit), { covers: [cover] });
  put(p);
  const a = await screen(await openTab(), "k", () => 5);
  // Retaken on another device: the server reset that layer; the numbers say this device's copy is of the old picture
  (server.state as { layers: { edit: { source: unknown; covers?: unknown[] } }[] }).layers[0].edit.source = { removeBackground: true };
  (server.state as { layers: { edit: { covers?: unknown[] } }[] }).layers[0].edit.covers = [];
  let refused = false;
  const real = fetch as unknown as (u: string, i?: { method?: string }) => Promise<Response>;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "PUT" && !refused) {
      refused = true;
      return new Response(JSON.stringify({ error: { code: "picture_changed", message: "A photo was retaken." } }), { status: 409, headers: { "Content-Type": "application/json" } });
    }
    return real(url, init);
  }));
  a.change("#111111"); await a.save();
  expect(refused).toBe(true);
  expect(puts.length, "sent again after meeting").toBe(1);
  const layer = (server.state as PictureState).layers[0];
  expect(covers(server.state), "no cover of the old photo").toBe(0);
  expect(layer.edit.source.cutoutRevision ?? null).toBeNull();
  expect(((server.state as PictureState).design as { serials?: Record<string, string> } | undefined)?.serials?.[layer.id], "read again").toBe("wait");
  expect(store().serverProblem).toBeUndefined();
  function store() { return JSON.parse(storage[KEY])[0] as { serverProblem?: string }; }
});

describe("a part hidden HERE while the server refuses every save: never lost (Akil's NO on 6fdf6bb)", () => {
  const mine: Cover = { x: 0.6, y: 0.6, width: 0.2, height: 0.1, color: "#14161a" };
  const hiddenHere = (p: unknown) => (readEditState((p as PictureState).layers[0].edit).covers ?? []).some((c) => Math.abs(c.x - 0.6) < 1e-6);
  const stored = () => (JSON.parse(storage[KEY]) as { picture: PictureState; unsent?: boolean; serverProblem?: string; keptChanging?: boolean }[])[0];
  for (const [name, refuse] of [
    ["kept changing (409 every time)", () => { server.revision++; return null; }],
    ["a lasting 422", () => new Response(JSON.stringify({ error: { code: "unsupported_edit", message: "Not accepted." } }), { status: 422, headers: { "Content-Type": "application/json" } })],
  ] as const) {
    it(`${name}: hidden after the refusal, a refresh, a reload, and the save that goes through`, async () => {
      put(collage());
      const store = await openTab();
      const a = await screen(store, "k", () => 5);
      let refusing = true;
      const real = fetch as unknown as (u: string, i?: { method?: string }) => Promise<Response>;
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
        if (init?.method === "PUT" && refusing) { const r = refuse(); if (r) return r; }
        return real(url, init);
      }));
      a.hide(mine); await a.save();
      expect(puts.length, "nothing accepted").toBe(0);
      expect(stored().unsent, "kept unsent").toBe(true);
      expect(!!(stored().keptChanging || stored().serverProblem), "and said").toBe(true);
      expect(hiddenHere(a.first() && { layers: [a.first()] }), "hidden on screen").toBe(true);
      // Another device saves meanwhile; this one looks again (opening, Save, back to the tab)
      server.revision += 2;
      await store.useCollages.getState().refresh("k"); a.effects(); await settle();
      expect(hiddenHere(stored().picture), "hidden after a refresh").toBe(true);
      expect(hiddenHere({ layers: [a.first()] }), "and on screen").toBe(true);
      // Reloaded: what's stored is all there is
      const again = await openTab();
      const b = await screen(again, "k", () => 5);
      await again.useCollages.getState().refresh("k"); b.effects(); await settle();
      expect(hiddenHere({ layers: [b.first()] }), "hidden after a reload").toBe(true);
      // The server takes it again: the next change saves it, hidden
      refusing = false;
      b.change("#444444"); await b.save();
      expect(puts.length, "saved").toBeGreaterThan(0);
      expect(hiddenHere(server.state), "hidden on the server").toBe(true);
      expect(stored().keptChanging ?? false).toBe(false);
      expect(stored().serverProblem).toBeUndefined();
    });
  }
});
