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

it("a server that keeps failing gets one try every 10 seconds, not one after another", async () => {
  const { useListings } = await import("./listings");
  fetch.mockReset().mockImplementation(async () => new Response("{}", { status: 500 }));
  useListings.getState().answer("k", "img", { brand: "Dell" });
  await vi.advanceTimersByTimeAsync(9900);
  expect(sent()).toBe(1);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toBe(2);
  fetch.mockImplementation(saved);
  await vi.advanceTimersByTimeAsync(10_000);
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
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent()).toBe(before + 1);
  expect(JSON.parse(String((fetch.mock.calls.at(-1)![1] as RequestInit).body))).toEqual({ brand: "Lenovo", model: "T14" });
});

it("an answer given while another is being sent goes right after it", async () => {
  const { useListings } = await import("./listings");
  fetch.mockReset().mockImplementation(saved);
  useListings.getState().answer("k", "img", { brand: "Dell" });
  useListings.getState().answer("k", "img", { model: "Latitude" });
  await vi.advanceTimersByTimeAsync(100);
  expect(fetch.mock.calls.map((c) => JSON.parse(String((c[1] as RequestInit).body)))).toEqual([{ brand: "Dell" }, { model: "Latitude" }]);
  expect(useListings.getState().entries.k.unsent).toEqual({});
});
