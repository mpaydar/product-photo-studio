import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fetch = vi.fn();
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const saved = async () => new Response(JSON.stringify({ revision: 1, listing: {} }));
const sent = () => fetch.mock.calls.filter((c) => (c[1] as RequestInit)?.method === "PATCH").length;

it("a server that keeps failing gets one try every few seconds, not one after another", async () => {
  const { useListings } = await import("./listings");
  fetch.mockReset().mockImplementation(async () => new Response("{}", { status: 500 }));
  useListings.getState().answer("k", "img", { brand: "Dell" });
  await vi.advanceTimersByTimeAsync(3900);
  expect(sent()).toBe(1);
  await vi.advanceTimersByTimeAsync(4000);
  expect(sent()).toBe(2);
  fetch.mockImplementation(saved);
  await vi.advanceTimersByTimeAsync(4000);
  expect(sent()).toBe(3);
  expect(useListings.getState().entries.k.unsent).toEqual({});
  await vi.advanceTimersByTimeAsync(20_000);
  expect(sent()).toBe(3);
});

it("several answers while the server fails: still one try per pause, with all of them", async () => {
  const { useListings } = await import("./listings");
  fetch.mockReset().mockImplementation(async () => new Response("{}", { status: 500 }));
  for (const brand of ["Dell", "HP", "Lenovo"]) {
    useListings.getState().answer("k", "img", { brand });
    await vi.advanceTimersByTimeAsync(100);
  }
  useListings.getState().answer("k", "img", { model: "T14" });
  await vi.advanceTimersByTimeAsync(100);
  const before = sent();
  await vi.advanceTimersByTimeAsync(4000);
  expect(sent()).toBe(before + 1);
  expect(JSON.parse(String((fetch.mock.calls.at(-1)![1] as RequestInit).body))).toEqual({ brand: "Lenovo", model: "T14" });
});
