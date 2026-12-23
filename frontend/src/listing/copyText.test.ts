import { afterEach, expect, it, vi } from "vitest";
import { copyHint, copyText } from "./copyText";

const field = () => ({ focus: vi.fn(), select: vi.fn(), setSelectionRange: vi.fn(), value: "Lenovo", isConnected: true }) as unknown as HTMLTextAreaElement;
const page = (works: boolean, clipboard?: object) => {
  const made = { ...field(), style: {}, remove: vi.fn() };
  const execCommand = vi.fn(() => works);
  vi.stubGlobal("navigator", { clipboard });
  vi.stubGlobal("document", { execCommand, createElement: () => made, body: { append: vi.fn() }, activeElement: null });
  return { made, execCommand };
};
afterEach(() => vi.unstubAllGlobals());

it("uses the clipboard where the browser gives it", async () => {
  const writeText = vi.fn(async () => {});
  const { execCommand } = page(true, { writeText });
  expect(await copyText("Lenovo", field())).toBe(true);
  expect(writeText).toHaveBeenCalledWith("Lenovo");
  expect(execCommand).not.toHaveBeenCalled();
});

it("copies the older way on plain http, where there is no clipboard", async () => {
  const { execCommand } = page(true);
  expect(await copyText("Lenovo", field())).toBe(true);
  expect(execCommand).toHaveBeenCalledWith("copy");
});

it("leaves the text selected for the seller when nothing works", async () => {
  page(false, { writeText: async () => { throw new Error("denied"); } });
  const f = field();
  expect(await copyText("Lenovo", f)).toBe(false);
  expect(f.setSelectionRange).toHaveBeenCalledWith(0, 6);
});

it("cleans up after copying text that has no box", async () => {
  const { made } = page(true);
  expect(await copyText("Brand: Lenovo")).toBe(true);
  expect(made.remove).toHaveBeenCalled();
});

it("says how to copy by hand on each device", () => {
  expect(copyHint(true, "iPhone")).toBe("Long-press the text to copy it.");
  expect(copyHint(false, "MacIntel")).toBe("Press ⌘C to copy it.");
  expect(copyHint(false, "Win32")).toBe("Press Ctrl+C to copy it.");
});
