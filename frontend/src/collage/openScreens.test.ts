import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { edit, readEditState, withCutout, type Cover } from "../editor/editState";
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
  const { meetServer } = await import("./retaken");
  const me = () => store.useCollages.getState().collages.find((c) => c.key === key)!;
  let h: History<PictureState> = startHistory(me().picture!), seen = me().merged;
  const effects = () => {
    const { merged } = me();
    if (merged !== seen) {
      seen = merged;
      const met = store.mergedWith.get(key);
      if (met && met.at === merged) h = mapHistory(h, (p) => meetServer(p, met.raw, met.server, true).picture);
    }
    if (JSON.stringify(me().picture) !== JSON.stringify(h.present)) store.useCollages.getState().update(key, h.present);
  };
  return {
    effects,
    /** The photo list changed (a new thumbnail, say). */
    photosChanged: () => {
      h = mapHistory(h, (p) => ({ ...p, layers: p.layers.map((l) => {
        const revision = l.id === p.layers[0].id ? cutoutOf() : undefined;
        if (!revision || l.edit.source.cutoutRevision === revision) return l;
        const removeBackground = l.edit.source.removeBackground || (p.kind === "group" && l.kind === "photo" && l.edit.source.cutoutRevision === null);
        return { ...l, edit: edit(withCutout(l.edit, revision), { source: { ...l.edit.source, cutoutRevision: revision, removeBackground } }) };
      }) }));
      effects();
    },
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
