import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../lib/http";
import { BUSY_PAUSE_MS, NoLongerWanted, untilThereIsRoom } from "./lowMemory";

const short = () => new ApiError("Not enough memory.", 503, { code: "low_memory" });
const settle = (p: Promise<unknown>) => p.then((value) => ({ value }), (error: unknown) => ({ error }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("busy twice, then room: sent again by itself every 5 s, and nobody hears of it", async () => {
  const send = vi.fn().mockRejectedValueOnce(short()).mockRejectedValueOnce(short()).mockResolvedValue("done");
  const end = settle(untilThereIsRoom(send, () => true));
  await vi.advanceTimersByTimeAsync(0);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(BUSY_PAUSE_MS - 1);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(BUSY_PAUSE_MS);
  expect(await end).toEqual({ value: "done" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).toHaveBeenCalledTimes(3);
});

it("three more times at most, then the seller is told", async () => {
  const send = vi.fn().mockImplementation(() => Promise.reject(short()));
  const end = settle(untilThereIsRoom(send, () => true));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).toHaveBeenCalledTimes(4);
  expect(await end).toMatchObject({ error: { code: "low_memory" } });
});

it("not sent again once it's no longer wanted, such as after an Undo", async () => {
  let wanted = true;
  const send = vi.fn().mockImplementation(() => Promise.reject(short()));
  const end = settle(untilThereIsRoom(send, () => wanted));
  await vi.advanceTimersByTimeAsync(1000);
  wanted = false;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(((await end) as { error: unknown }).error).toBeInstanceOf(NoLongerWanted);
});

it("any other failure is told at once: it may have been saved, or would only fail again", async () => {
  const send = vi.fn().mockRejectedValue(new ApiError("x", 503, { code: "overloaded" }));
  expect(await settle(untilThereIsRoom(send, () => true))).toMatchObject({ error: { code: "overloaded" } });
  expect(send).toHaveBeenCalledTimes(1);
});
