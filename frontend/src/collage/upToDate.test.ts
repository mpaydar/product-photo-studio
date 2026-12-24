import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newCollage } from "./build";
import type { PictureState } from "./pictureState";

// A stalled connection gives no answer and no error (Akil's reading of 9c910f1): opening and saving go on after CHECK_MS
let storage: Record<string, string>;
const KEY = "studio.collages";
const picture = () => newCollage(["a", "b"].map((k) => ({ key: k, imageId: k, width: 800, height: 600, cutoutRevision: 5, editRevision: 0, covers: [], screenshot: false })) as never) as PictureState;

beforeEach(() => {
  vi.useFakeTimers();
  storage = { [KEY]: JSON.stringify([{ key: "k", picture: picture(), serverId: "s1", revision: 1, updatedAt: 1 }]) };
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage[k] ?? null, setItem: (k: string, v: string) => { storage[k] = v; }, removeItem: (k: string) => delete storage[k], key: () => null, length: 0 });
  vi.stubGlobal("window", { addEventListener: () => undefined, removeEventListener: () => undefined });
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("no answer at all: after the limit it goes on with this copy, as unchecked", async () => {
  vi.stubGlobal("fetch", vi.fn((_u: string, init?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  })));
  const { upToDate, CHECK_MS } = await import("./upToDate");
  const answer = upToDate("k");
  await vi.advanceTimersByTimeAsync(CHECK_MS - 1);
  let settled = false;
  void answer.then(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(0);
  expect(settled, "not before the limit").toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await answer).toBe("unchecked");
});

it("an answer after the limit changes nothing: this copy stays, never replaced behind the seller's back", async () => {
  const server = { ...picture(), background: { kind: "color", color: "#123456" } };
  // Ignores the abort, as a slow server could: the answer still comes, late
  vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => setTimeout(() => resolve(new Response(JSON.stringify({ id: "s1", revision: 9, state: server }), { status: 200, headers: { "Content-Type": "application/json" } })), 30_000))));
  const { upToDate, CHECK_MS } = await import("./upToDate");
  const { useCollages } = await import("./collages");
  const before = JSON.stringify(useCollages.getState().collages.find((x) => x.key === "k")!.picture);
  const answer = upToDate("k");
  await vi.advanceTimersByTimeAsync(CHECK_MS);
  expect(await answer).toBe("unchecked");
  await vi.advanceTimersByTimeAsync(30_000);
  const c = useCollages.getState().collages.find((x) => x.key === "k")!;
  expect(c.revision).toBe(1);
  expect(JSON.stringify(c.picture)).toBe(before);
  expect(c.refreshed).toBeUndefined();
});

it("answered in time with a newer copy: replaced", async () => {
  const server = { ...picture(), background: { kind: "color", color: "#123456" } };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "s1", revision: 9, state: server }), { status: 200, headers: { "Content-Type": "application/json" } })));
  const { upToDate } = await import("./upToDate");
  const answer = upToDate("k");
  await vi.advanceTimersByTimeAsync(100);
  expect(await answer).toBe("replaced");
});
