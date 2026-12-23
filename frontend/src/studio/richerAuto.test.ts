import { beforeEach, describe, expect, it, vi } from "vitest";
import { newEditState, readEditState, withCutout } from "../editor/editState";
import { lightUntouched, richerMark, richerTagged, setRicherMark, withAutoRicher, withRicherDarks } from "./richerAuto";

let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
});

const cut = () => withCutout(newEditState(), 2);

describe("Richer darks by itself", () => {
  it("is stored only when on, and read back", () => {
    const on = withRicherDarks(cut(), true);
    expect(on.adjust).toEqual({ brightness: 0, contrast: 0, richerDarks: true });
    expect(readEditState(JSON.parse(JSON.stringify(on))).adjust.richerDarks).toBe(true);
    const off = withRicherDarks(on, false);
    expect("richerDarks" in off.adjust).toBe(false);
    expect(JSON.stringify(off)).not.toContain("richerDarks");
    expect(readEditState({ ...JSON.parse(JSON.stringify(off)), adjust: { brightness: 0, contrast: 0, richerDarks: "yes" } }).adjust.richerDarks).toBeUndefined();
  });

  it("only with a cutout and Light untouched", () => {
    expect(lightUntouched(cut())).toBe(true);
    expect(lightUntouched(newEditState())).toBe(false);
    expect(lightUntouched({ ...cut(), adjust: { brightness: 0.2, contrast: 0 } })).toBe(false);
    expect(lightUntouched(withRicherDarks(cut(), true))).toBe(false);
  });

  it("goes on for Save all only when the check fired and the photo wasn't opened since", () => {
    expect(withAutoRicher("a", cut()).adjust.richerDarks).toBeUndefined();
    setRicherMark("a", "apply");
    expect(withAutoRicher("a", cut()).adjust.richerDarks).toBe(true);
    expect(withAutoRicher("a", { ...cut(), adjust: { brightness: 0, contrast: 0.3 } }).adjust.richerDarks).toBeUndefined();
    // Opened, then taken off: never put back
    setRicherMark("a", "applied");
    expect(withAutoRicher("a", cut()).adjust.richerDarks).toBeUndefined();
    setRicherMark("b", "checked");
    expect(withAutoRicher("b", cut()).adjust.richerDarks).toBeUndefined();
  });

  it("tags the card: waiting to be applied, or applied by itself and still on", () => {
    expect(richerTagged("a")).toBe(false);
    setRicherMark("a", "apply");
    expect(richerTagged("a")).toBe(true);
    setRicherMark("a", "applied");
    expect(richerTagged("a", withRicherDarks(cut(), true))).toBe(true);
    expect(richerTagged("a", cut())).toBe(false);
    expect(richerMark("zz")).toBeUndefined();
  });
});
