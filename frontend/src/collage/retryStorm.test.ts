import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newCollage } from "./build";
import type { PictureState } from "./pictureState";

// Akil's run on 6fdf6bb: only the collage's save got no answer while other requests did, and ~1,500 saves went out.
// Any request that succeeds says "back" (lib/connection), and each "back" sent the waiting collage again at once.
let storage: Record<string, string>, puts: number;
const KEY = "studio.collages";
const picture = () => newCollage(["a", "b"].map((k) => ({ key: k, imageId: k, width: 800, height: 600, cutoutRevision: 5, editRevision: 0, covers: [], screenshot: false })) as never) as PictureState;

beforeEach(() => {
  vi.useFakeTimers();
  puts = 0;
  storage = { [KEY]: JSON.stringify([{ key: "k", picture: picture(), serverId: "s1", revision: 1, unsent: true, updatedAt: 1 }]) };
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage[k] ?? null, setItem: (k: string, v: string) => { storage[k] = v; }, removeItem: (k: string) => delete storage[k], key: () => null, length: 0 });
  vi.stubGlobal("window", { addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: { method?: string }) => {
    if (init?.method === "PUT") { puts++; throw new TypeError("Failed to fetch"); }
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("a save that keeps failing while other requests succeed is tried at most once per 10 s, and gives up", async () => {
  await import("./collages");
  const { reachable, unreachable } = await import("../lib/connection");
  // A minute in which the photo list (or anything else) answers 20 times a second
  for (let t = 0; t < 60_000; t += 50) {
    unreachable();
    reachable();
    await vi.advanceTimersByTimeAsync(50);
  }
  expect(puts, "about one a 10 s at most").toBeLessThanOrEqual(7);
  expect(puts).toBeGreaterThanOrEqual(2);
  // And far fewer than one per "back" over a long time: the tries stop
  const before = puts;
  for (let t = 0; t < 4 * 3600_000; t += 60_000) { reachable(); await vi.advanceTimersByTimeAsync(60_000); }
  expect(puts - before).toBeLessThanOrEqual(25);
});
