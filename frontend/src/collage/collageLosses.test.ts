import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edit, readEditState } from "../editor/editState";
import { change as step, startHistory } from "../lib/history";
import { newCollage } from "./build";
import type { PictureState } from "./pictureState";

/**
 * Ways a change made here gets lost while a collage is saved, found reading frontend/collage-leak e85e141. The store
 * and the screen's sync are the real ones, the server is a stand-in that refuses an older base, as the real one does.
 */
type Store = typeof import("./collages");
type Init = { method?: string; body?: string };
const ID = "s1", KEY = "studio.collages";
let storage: Record<string, string>, server: { revision: number; state: PictureState };
let purges: (string[] | undefined)[];
/** Before a request is answered: may do something else first, or answer in the server's place. */
let before: (method: string) => Promise<Response | void>;

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refused = (status: number, code = "refused") => answer({ error: { code, message: "Refused." } }, status);
const tick = () => new Promise((r) => setTimeout(r));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

beforeEach(() => {
  storage = {}; purges = []; before = async () => undefined;
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage[k] ?? null, setItem: (k: string, v: string) => { storage[k] = v; }, removeItem: (k: string) => delete storage[k] });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: Init) => {
    const method = init?.method ?? "GET";
    const instead = await before(method);
    if (instead) return instead;
    if (method === "GET") return answer({ id: ID, ...server });
    const body = JSON.parse(init!.body!) as { state: PictureState; base_revision?: number; purge?: string[] };
    if (method === "PUT" && body.base_revision !== server.revision) return refused(409, "edit_conflict");
    if (method === "PUT") purges.push(body.purge);
    server = { revision: server.revision + 1, state: body.state };
    return answer({ id: ID, revision: server.revision });
  }));
});
afterEach(() => vi.unstubAllGlobals());

const collage = (...photos: string[]) => {
  const p = newCollage(photos.map((k) => ({ key: k, imageId: k, width: 800, height: 600, cutoutRevision: 5, editRevision: 0, covers: [], screenshot: false })));
  return { ...p, design: { ...(p.design as object), serials: {} } } as PictureState;
};
/** A part hidden on one of its photos. */
const hide = (p: PictureState, n: number): PictureState => ({ ...p, layers: p.layers.map((l, i) => (i !== n ? l
  : { ...l, edit: edit(readEditState(l.edit), { covers: [{ x: 0.3, y: 0.4, width: 0.4, height: 0.2, color: "#14161a" }] }) })) });
const hidden = (p: PictureState | undefined, n: number) => readEditState(p!.layers[n].edit).covers?.length ?? 0;
const red = (p: PictureState): PictureState => ({ ...p, background: { kind: "color", color: "#ff0000" } });

/** The page opened (or loaded again) with what this browser has stored. */
const open = async () => {
  vi.stubGlobal("window", { addEventListener: () => undefined });
  vi.resetModules();
  const { useCollages }: Store = await import("./collages");
  const { syncScreen } = await import("./openScreen");
  const store = () => useCollages.getState();
  return { store, syncScreen, me: () => store().collages.find((c) => c.key === "k")! };
};
const put = (p: PictureState) => {
  storage[KEY] = JSON.stringify([{ key: "k", picture: p, serverId: ID, revision: 1, updatedAt: 1 }]);
  server = { revision: 1, state: JSON.parse(JSON.stringify(p)) };
};

describe("1: a part hidden here while a refused save is being met", () => {
  for (const during of ["PUT", "GET"]) it(`during the ${during}: it stays on the screen and reaches the server`, async () => {
    put(collage("a", "b"));
    const { store, syncScreen, me } = await open();
    let h = startHistory(me().picture!);
    const seen = { written: JSON.stringify(h.present) };
    const effects = () => {
      const { history, write } = syncScreen(h, me(), seen);
      h = history;
      if (write) store().update("k", write);
    };
    const change = (p: PictureState) => { h = step(h, p); effects(); };
    // Another device hid a part on the first photo
    server = { revision: 2, state: hide(server.state, 0) };
    change(red(h.present));
    let once = false;
    before = async (method) => {
      if (once || method !== during) return;
      once = true;
      change(hide(h.present, 1));
    };
    await store().sync("k");
    effects();
    await store().sync("k");
    effects();
    expect({ screen: hidden(h.present, 1), stored: hidden(me().picture, 1), server: hidden(server.state, 1) }).toEqual({ screen: 1, stored: 1, server: 1 });
    expect(hidden(server.state, 0), "the other device's stays too").toBe(1);
  });
});

describe("2: a refused save never makes a change here count as sent", () => {
  for (const status of [400, 404, 409, 413, 422]) it(`refused with ${status}, then a newer copy is on the server`, async () => {
    put(collage("a", "b"));
    const { store, me } = await open();
    let refuse = true;
    before = async (method) => (refuse && method === "PUT" ? refused(status) : undefined);
    store().update("k", hide(me().picture!, 1));
    await store().sync("k").catch(() => undefined);
    refuse = false;
    server = { revision: 2, state: hide(server.state, 0) };
    await store().refresh("k");
    expect([hidden(me().picture, 0), hidden(me().picture, 1)]).toEqual([1, 1]);
  });
});

describe("3: a photo taken out for good", () => {
  const sizeOf = () => ({ width: 800, height: 600 });
  it("while a save is on its way: the server is still asked to delete its copies", async () => {
    put(collage("a", "b", "c"));
    const { store, me } = await open();
    let out: Promise<unknown> | undefined;
    before = async (method) => {
      if (out || method !== "PUT") return;
      await tick();
      out = store().takeOut("c", sizeOf);
      await tick();
    };
    store().update("k", red(me().picture!));
    await store().sync("k");
    expect(await out).toEqual({ done: 1, total: 1, problem: undefined });
    expect(purges).toContainEqual(["c"]);
  });
  it("offline, then the page is loaded again: asked then", async () => {
    put(collage("a", "b", "c"));
    const { store } = await open();
    before = async () => { throw new TypeError("offline"); };
    expect(await store().takeOut("c", sizeOf)).toMatchObject({ done: 0, problem: "offline" });
    await settle(); // The first page's own start has tried too
    before = async () => undefined;
    const again = await open();
    await settle();
    expect(purges).toEqual([["c"]]);
    expect(again.me().purge).toBeUndefined();
  });
  it("refused, then the page is loaded again: not forgotten", async () => {
    put(collage("a", "b", "c"));
    const { store } = await open();
    before = async (method) => (method === "PUT" ? refused(422) : undefined);
    await store().takeOut("c", sizeOf);
    before = async () => undefined;
    const again = await open();
    again.store().update("k", red(again.me().picture!));
    await again.store().sync("k");
    expect(purges).toEqual([["c"]]);
  });
});

describe("4: a server away for hours", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("what wasn't sent goes once it's back, without a new change or loading the page", async () => {
    vi.useFakeTimers();
    put(collage("a", "b"));
    const { store, me } = await open();
    const { reachable } = await import("../lib/connection");
    before = async () => { throw new TypeError("offline"); };
    store().update("k", hide(me().picture!, 1));
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
    before = async () => undefined;
    reachable();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect({ server: hidden(server.state, 1), unsent: me().unsent }).toEqual({ server: 1, unsent: false });
  });
});
