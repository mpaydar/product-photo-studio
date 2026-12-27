import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runHook } from "../../studio/hookRunner.testutil";
import type { CameraSource, Distance } from "../source";
import { useDistance } from "./useDistance";

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("../../studio/hookRunner.testutil")).hooks }));

const middle = { x: 0.11, y: 0.11, w: 0.78, h: 0.78 }, side = { x: 0, y: 0.1, w: 0.4, h: 0.5 };
let phone: Distance, box: typeof middle | undefined, running: number | undefined;
let asked: unknown[], freed: number, told: (boolean | undefined)[];
const measureDistance = vi.fn(async () => true);
const setZoom = vi.fn(async (zoom: number) => {
  // A phone without depth at 2x: its camera changes by itself, both ways
  phone = { ...phone, zoom, on: zoom === 1, metres: zoom === 1 ? 0.32 : undefined };
  return true;
});
const source = { distance: async (b: unknown) => (asked.push(b), phone), measureDistance, setZoom } as unknown as CameraSource;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const start = async () => {
  const hook = runHook(() => useDistance({ source, running, box, onFree: () => void freed++, onNear: (n) => void told.push(n?.ok) }));
  await wait(10);
  return hook;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("localStorage", { getItem: () => "off", setItem: () => {} });
  phone = { available: true, on: true, failed: false, metres: 0.32, zoom: 1, minFocusM: 0.2 };
  [box, running, asked, freed, told] = [middle, 1, [], 0, []];
  measureDistance.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks for what's in the box, wherever the seller moves it", async () => {
  const hook = await start();
  expect(hook.now.now?.metres).toBe(0.32);
  box = side;
  phone = { ...phone, metres: 0.6 };
  hook.again();
  await wait(300);
  expect([asked[0], asked.at(-1)]).toEqual([middle, side]);
  expect(hook.now.now?.metres).toBe(0.6);
});
it("the phone not sure: no distance, and no answer about too close", async () => {
  phone = { ...phone, metres: undefined };
  const hook = await start();
  expect(hook.now.now?.metres).toBeUndefined();
  expect(told.every((t) => t === undefined)).toBe(true);
});
it("too close only by a sure reading", async () => {
  phone = { ...phone, metres: 0.12 };
  await start();
  expect(told.at(-1)).toBe(false);
  phone = { ...phone, metres: 0.4 };
  await wait(300);
  expect(told.at(-1)).toBe(true);
});
it("never switches LiDAR itself, on or off, and an 'off' remembered from the old button doesn't count", async () => {
  const hook = await start();
  phone = { ...phone, on: false, metres: undefined };
  await wait(1000);
  await hook.now.zoomTo(2);
  await hook.now.zoomTo(1);
  expect(measureDistance).not.toHaveBeenCalled();
});
it("the start frees nothing; each change of the phone's camera frees the held focus once", async () => {
  const hook = await start();
  await wait(1000);
  expect(freed).toBe(0);
  await hook.now.zoomTo(2);
  await wait(1000);
  expect([freed, hook.now.now?.zoom, hook.now.now?.metres]).toEqual([1, 2, undefined]);
  await hook.now.zoomTo(1);
  await wait(1000);
  expect([freed, hook.now.now?.metres]).toEqual([2, 0.32]);
});
it("the camera off: nothing is shown or asked any more", async () => {
  const hook = await start();
  running = undefined;
  hook.again();
  const n = asked.length;
  await wait(1000);
  expect([hook.now.now, asked.length, told.at(-1)]).toEqual([undefined, n, undefined]);
});
