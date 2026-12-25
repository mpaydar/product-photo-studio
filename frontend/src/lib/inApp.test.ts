import { afterEach, expect, it, vi } from "vitest";
import { inApp } from "./inApp";

afterEach(() => vi.unstubAllGlobals());

it("is the app only where Capacitor says it runs natively", () => {
  expect(inApp()).toBe(false);
  vi.stubGlobal("Capacitor", { isNativePlatform: () => false });
  expect(inApp()).toBe(false);
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  expect(inApp()).toBe(true);
});
