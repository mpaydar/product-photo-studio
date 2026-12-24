import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fetched = vi.fn();
let online = true;
async function fresh() {
  vi.resetModules();
  return import("./connection");
}
beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  fetched.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("navigator", { get onLine() { return online; } });
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("says nothing after one failed request when the next look works", async () => {
  const c = await fresh();
  const back = vi.fn();
  c.onBack(back);
  c.unreachable();
  expect(c.useConnection.getState().down).toBeUndefined();
  fetched.mockResolvedValue({ status: 200 });
  await vi.advanceTimersByTimeAsync(c.PROBE_MS);
  expect(c.useConnection.getState().down).toBeUndefined();
  expect(back).toHaveBeenCalledTimes(1);
});

it("counts requests that fail together as one", async () => {
  const c = await fresh();
  c.unreachable();
  c.unreachable();
  c.unreachable();
  expect(c.useConnection.getState().down).toBeUndefined();
});

it("says the server can't be reached after failures in a row, and stops saying so by itself", async () => {
  const c = await fresh();
  c.unreachable();
  await vi.advanceTimersByTimeAsync(c.PROBE_MS);
  expect(c.useConnection.getState().down).toBe("server");
  let resumed = false;
  void c.whenBack().then(() => (resumed = true));
  await vi.advanceTimersByTimeAsync(c.PROBE_MS);
  expect(resumed).toBe(false);
  fetched.mockResolvedValue({ status: 200 });
  await vi.advanceTimersByTimeAsync(c.PROBE_MS);
  expect(c.useConnection.getState().down).toBeUndefined();
  expect(resumed).toBe(true);
  // Nothing left to look for
  fetched.mockClear();
  await vi.advanceTimersByTimeAsync(c.PROBE_MS * 3);
  expect(fetched).not.toHaveBeenCalled();
});

it("says so at once when the browser goes offline, and looks at once when it's back", async () => {
  const c = await fresh();
  online = false;
  window.dispatchEvent(new Event("offline"));
  expect(c.useConnection.getState().down).toBe("offline");
  online = true;
  fetched.mockResolvedValue({ status: 200 });
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(0);
  expect(c.useConnection.getState().down).toBeUndefined();
});

it("takes a gateway's error page for no connection to the server", async () => {
  const c = await fresh();
  expect([502, 504, 522, 530].every(c.isGateway)).toBe(true);
  expect([500, 503, 404, 200].some(c.isGateway)).toBe(false);
  fetched.mockResolvedValue({ status: 530 });
  c.unreachable();
  await vi.advanceTimersByTimeAsync(c.PROBE_MS);
  expect(c.useConnection.getState().down).toBe("server");
});
