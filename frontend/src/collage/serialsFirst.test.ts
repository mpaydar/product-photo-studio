import { describe, expect, it } from "vitest";
import { ApiError } from "../lib/http";
import { hidingLine, orderWithSerials, SERIALS_LATE } from "./serialsFirst";

const pending = (estimate?: number, retryAfterMs?: number) => new ApiError("Checking", 409, { code: "text_pending", estimateSeconds: estimate, retryAfterMs });

describe("a collage file waits for its photos' serial checks", () => {
  it("asks again every 2 s, saying how long, then makes it", async () => {
    let t = 0, calls = 0;
    const lines: (string | undefined)[] = [];
    const waits: number[] = [];
    const made = await orderWithSerials(async () => {
      calls++;
      if (calls < 3) throw pending(calls === 1 ? 8 : 4);
      return "file";
    }, { onWait: (l) => lines.push(l), sleep: async (ms) => { waits.push(ms); t += ms; }, now: () => t });
    expect(made).toBe("file");
    expect(waits).toEqual([2000, 2000]);
    expect(lines).toEqual(["Hiding serials… (8 s)", "Hiding serials… (4 s)", undefined]);
  });
  it("never sooner than the server asked (Retry-After, up to 30 s)", async () => {
    let t = 0, calls = 0;
    const waits: number[] = [];
    await orderWithSerials(async () => { if (++calls < 2) throw pending(undefined, 5000); return 1; }, { onWait: () => {}, sleep: async (ms) => { waits.push(ms); t += ms; }, now: () => t });
    expect(waits).toEqual([5000]);
  });
  it("after 2 minutes: a clear line, never a silent loop", async () => {
    let t = 0;
    const lines: (string | undefined)[] = [];
    await expect(orderWithSerials(async () => { throw pending(); }, { onWait: (l) => lines.push(l), sleep: async (ms) => { t += ms; }, now: () => t })).rejects.toThrow(SERIALS_LATE);
    expect(t).toBeLessThanOrEqual(120_000);
    expect(lines.at(-1)).toBeUndefined();
    expect(lines.filter(Boolean).length).toBe(60);
  });
  it("other errors as they are", async () => {
    await expect(orderWithSerials(async () => { throw new ApiError("Full", 507, { code: "storage_full" }); }, { onWait: () => {} })).rejects.toThrow("Full");
  });
  it("the line: whole seconds, at least 1", () => {
    expect(hidingLine(0.2)).toBe("Hiding serials… (1 s)");
    expect(hidingLine(12.6)).toBe("Hiding serials… (13 s)");
  });
});
