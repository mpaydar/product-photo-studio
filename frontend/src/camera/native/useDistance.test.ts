import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runHook } from "../../studio/hookRunner.testutil";
import type { CameraSource, Distance } from "../source";
import { useDistance } from "./useDistance";

vi.mock("react", async (actual) => ({ ...(await actual<object>()), ...(await import("../../studio/hookRunner.testutil")).hooks }));

const middle = { x: 0.11, y: 0.11, w: 0.78, h: 0.78 }, side = { x: 0, y: 0.1, w: 0.4, h: 0.5 };
let phone: Distance, box: typeof middle | undefined, running: number | undefined;
let asked: unknown[], freed: number, told: (boolean | undefined)[], taking: boolean, changing: boolean[];
const measureDistance = vi.fn(async () => true);
const turns = async (zoom: number) => {
  // A phone without depth at 2x: its camera changes by itself, both ways
  phone = { ...phone, zoom, on: zoom === 1, metres: zoom === 1 ? 0.32 : undefined };
  return true;
};
const setZoom = vi.fn(turns);
const source = { distance: async (b: unknown) => (asked.push(b), phone), measureDistance, setZoom } as unknown as CameraSource;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const start = async () => {
  const hook = runHook(() => useDistance({ source, running, box, taking, onChanging: (c) => void changing.push(c), onFree: () => void freed++, onNear: (n) => void told.push(n?.ok) }));
  await wait(10);
  return hook;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("localStorage", { getItem: () => "off", setItem: () => {} });
  phone = { available: true, on: true, failed: false, metres: 0.32, zoom: 1, minFocusM: 0.2 };
  [box, running, asked, freed, told, taking, changing] = [middle, 1, [], 0, [], false, []];
  measureDistance.mockClear();
  setZoom.mockReset().mockImplementation(turns);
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

const slowly = (ms: number, works: boolean) => setZoom.mockImplementation(async (zoom: number) => {
  await new Promise((r) => setTimeout(r, ms));
  if (works) phone = { ...phone, zoom };
  return works;
});
it("a slow change: the pressed one is marked at once, said after a moment, and both end with it", async () => {
  slowly(1000, true);
  const hook = await start();
  void hook.now.zoomTo(2);
  await wait(10);
  expect([hook.now.wish, hook.now.said]).toEqual([2, undefined]);
  await wait(400);
  expect([hook.now.wish, hook.now.said]).toEqual([2, "Switching to 2x…"]);
  await wait(800);
  expect([hook.now.wish, hook.now.said, hook.now.now?.zoom]).toEqual([undefined, undefined, 2]);
});
it("a quick change says nothing", async () => {
  slowly(50, true);
  const hook = await start();
  void hook.now.zoomTo(2);
  for (let i = 0; i < 20; i++) {
    await wait(50);
    expect(hook.now.said).toBeUndefined();
  }
});
it("refused: said for a while, the camera's own zoom stays marked, and it can be tried again", async () => {
  slowly(50, false);
  const hook = await start();
  void hook.now.zoomTo(2);
  await wait(200);
  expect([hook.now.wish, hook.now.said, hook.now.failed, hook.now.now?.zoom]).toEqual([undefined, "Couldn't switch to 2x. Try again", true, 1]);
  slowly(50, true);
  void hook.now.zoomTo(2);
  await wait(200);
  expect([hook.now.said, hook.now.failed, hook.now.now?.zoom]).toEqual([undefined, false, 2]);
  slowly(50, false);
  void hook.now.zoomTo(1);
  await wait(200);
  expect(hook.now.said).toBe("Couldn't switch to 1x. Try again");
  await wait(5000);
  expect(hook.now.said).toBeUndefined();
});
it("refused, but the camera gets there after all: nothing is said any more", async () => {
  slowly(50, false);
  const hook = await start();
  void hook.now.zoomTo(2);
  await wait(200);
  phone = { ...phone, zoom: 2 };
  await wait(300);
  expect(hook.now.said).toBeUndefined();
});
it("pressed again meanwhile: the last one counts", async () => {
  slowly(1000, true);
  const hook = await start();
  setZoom.mockClear();
  void hook.now.zoomTo(2);
  await wait(300);
  void hook.now.zoomTo(1);
  await wait(10);
  expect(hook.now.wish).toBe(1);
  void hook.now.zoomTo(1);
  await wait(2500);
  expect(setZoom.mock.calls.map(([z]) => z)).toEqual([2, 1]);
  expect([hook.now.wish, hook.now.now?.zoom]).toEqual([undefined, 1]);
});
it("no answer from the phone: said too, not waited for forever", async () => {
  setZoom.mockImplementation(() => new Promise(() => {}));
  const hook = await start();
  void hook.now.zoomTo(2);
  await wait(6500);
  expect([hook.now.wish, hook.now.said]).toEqual([undefined, "Couldn't switch to 2x. Try again"]);
});
it("the camera closed meanwhile: nothing is said when it opens again", async () => {
  slowly(1000, false);
  const hook = await start();
  void hook.now.zoomTo(2);
  await wait(500);
  running = undefined;
  hook.again();
  await wait(1000);
  running = 2;
  hook.again();
  await wait(300);
  expect([hook.now.wish, hook.now.said]).toEqual([undefined, undefined]);
});
it("the shutter is told to wait from the press until a moment after the change, also one that failed", async () => {
  for (const works of [true, false]) {
    slowly(1000, works);
    const hook = await start();
    await wait(1000);
    void hook.now.zoomTo(2);
    await wait(10);
    expect(changing.at(-1)).toBe(true);
    await wait(1200);
    expect(changing.at(-1)).toBe(true);
    await wait(500);
    expect(changing.at(-1)).toBe(false);
    hook.leave();
    phone = { ...phone, zoom: 1 };
  }
});
it("pressed while a photo is being taken: asked of the phone only once the photo is there", async () => {
  slowly(50, true);
  const hook = await start();
  setZoom.mockClear();
  taking = true;
  hook.again();
  void hook.now.zoomTo(2);
  await wait(1000);
  expect([setZoom.mock.calls.length, hook.now.wish, hook.now.said]).toEqual([0, 2, "Switching to 2x…"]);
  taking = false;
  hook.again();
  await wait(300);
  expect([setZoom.mock.calls.length, hook.now.said, hook.now.now?.zoom]).toEqual([1, undefined, 2]);
});
it("pressed during a photo and then the camera closes: the phone is never asked", async () => {
  const hook = await start();
  setZoom.mockClear();
  taking = true;
  hook.again();
  void hook.now.zoomTo(2);
  running = undefined;
  hook.again();
  taking = false;
  hook.again();
  await wait(1000);
  expect(setZoom).not.toHaveBeenCalled();
});
