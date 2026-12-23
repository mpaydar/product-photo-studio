import { expect, it, vi } from "vitest";
import { loadOnce } from "./loadOnce";

it("loads once, however often it's asked, and keeps the result at hand", async () => {
  const load = vi.fn(async () => "screen");
  const one = loadOnce(load);
  expect(one.ready()).toBeUndefined();
  await Promise.all([one.start(), one.start()]);
  await one.start();
  expect(load).toHaveBeenCalledTimes(1);
  expect(one.ready()).toBe("screen");
});

it("asks again after a load that failed", async () => {
  const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue("screen");
  const one = loadOnce(load);
  await expect(one.start()).rejects.toThrow("offline");
  expect(one.ready()).toBeUndefined();
  await one.start();
  expect(one.ready()).toBe("screen");
});
