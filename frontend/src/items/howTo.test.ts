import { describe, expect, it } from "vitest";
import { HOW_TO } from "./howTo";
import { allShots } from "./shots";

describe("how-to cards", () => {
  const cards = Object.values(HOW_TO).flat();
  it("never give a Mac a command", () => {
    for (const c of cards.filter((c) => c.device === "Mac")) {
      expect(c.command).toBeUndefined();
      expect(JSON.stringify(c)).not.toMatch(/terminal|sudo|curl|powercfg|\$ /i);
    }
  });
  it("never say paste or copy", () => {
    expect(JSON.stringify(HOW_TO)).not.toMatch(/paste|copy/i);
  });
  it("show steps only with a maker's page", () => {
    for (const c of cards) if (c.steps || c.command) expect(c.source?.url, c.device).toMatch(/^https:\/\/(support\.apple|support\.microsoft|www\.dell|support\.google|www\.playstation)\.com\//);
  });
  it("Windows' battery command says the sentence word for word", () => {
    const win = HOW_TO["laptop.battery-health"].find((c) => c.device === "Windows")!;
    expect(win.command?.line).toBe("powercfg /batteryreport");
    expect(win.command?.note).toBe("This makes a battery report file on your PC. It doesn't change settings or send anything.");
  });
  it("are for real shots", () => {
    const ids = new Set(allShots().map((s) => s.id));
    for (const id of Object.keys(HOW_TO)) expect(ids.has(id), id).toBe(true);
  });
});
