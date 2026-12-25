import { expect, it } from "vitest";
import { addBlind, blindEntries, blindLines } from "./blindLog";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

it("keeps each blind photo's record on the phone, and lists it to copy", () => {
  const s = memory();
  expect(blindEntries(s)).toEqual([]);
  addBlind({ at: "2026-12-25T10:00:00.000Z", round: 1, name: "camera-x-r1-blur.jpg", tips: ["blur", "dim"], ready: false, mean: 12.5, peak: 40, pitch: 3.2, roll: -1.5 }, s);
  addBlind({ at: "2026-12-25T10:00:05.000Z", round: 1, name: "camera-y-r1-ready.jpg", tips: [], ready: true }, s);
  const lines = blindLines(blindEntries(s));
  expect(lines[0]).toBe("camera log: 2 photos");
  expect(lines[2]).toBe("2026-12-25T10:00:00.000Z\tr1\tcamera-x-r1-blur.jpg\tnot ready\tblur,dim\t12.5\t40\t3.2\t-1.5\t-");
  expect(lines[3]).toBe("2026-12-25T10:00:05.000Z\tr1\tcamera-y-r1-ready.jpg\tready\t-\t-\t-\t-\t-\t-");
  // ?camlog=1 photos are marked "shown"; no motion is a note
  addBlind({ at: "t", round: 0, name: "camera-z.jpg", tips: [], ready: true, noMotion: true }, s);
  expect(blindLines(blindEntries(s))[4]).toBe("t\tshown\tcamera-z.jpg\tready\t-\t-\t-\t-\t-\tno motion");
  expect(blindEntries({ getItem: () => "not json" })).toEqual([]);
});
