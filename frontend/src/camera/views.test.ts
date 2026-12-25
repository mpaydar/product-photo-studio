import { afterEach, expect, it, vi } from "vitest";

// The hook's effect, run by hand: no page is needed to see whether it throws
vi.mock("react", () => ({ useState: (v: unknown) => [v, () => undefined], useEffect: (f: () => unknown) => void f() }));
import { canUseCamera, useHasCamera } from "./views";

afterEach(() => { vi.unstubAllGlobals(); });

it("in the app over plain http the browser has no mediaDevices: the start screen still opens", () => {
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true, Plugins: { StudioCamera: {} } });
  vi.stubGlobal("navigator", { userAgent: "iPhone" });
  expect(canUseCamera()).toBe(true);
  expect(useHasCamera()).toBe(false);
});
