import { expect, it, vi } from "vitest";
import { newEditState, readEditState, type EditState, type Stroke } from "../editor/editState";

vi.mock("./server", () => ({ getEdit: vi.fn(), putEdit: vi.fn() }));
const { meetEdits, meetSince } = await import("./edits");

/**
 * Every combination of a small model of what is seen (after Backend 2's review): two places on the item, p and q, and
 * the background b. Cutout version 5 shows the item, 6 has p tapped away, 7 has q; plus up to one brush stroke.
 */
const SPOTS = ["p", "q", "b"] as const;
const AT = { p: [0.1, 0.1, 0.11, 0.1], q: [0.2, 0.2, 0.21, 0.2], pq: [0.1, 0.1, 0.2, 0.2] };
const stroke = (mode: Stroke["mode"], where: keyof typeof AT): Stroke => ({ mode, size: 0.1, points: AT[where] });
const reaches = (s: Stroke, spot: string) => (Object.keys(AT) as (keyof typeof AT)[]).some((w) => w.includes(spot) && String(AT[w]) === String(s.points));
const sees = (s: EditState, spot: (typeof SPOTS)[number]) => {
  const { removeBackground, cutoutRevision } = s.source;
  const start = !removeBackground || (spot !== "b" && !(cutoutRevision === 6 && spot === "p") && !(cutoutRevision === 7 && spot === "q"));
  return s.brush.reduce((seen, k) => (spot !== "b" && reaches(k, spot) ? k.mode === "restore" : seen), start);
};
const BRUSHES = [[], [stroke("erase", "p")], [stroke("erase", "q")], [stroke("restore", "p")], [stroke("restore", "pq")]];
const SOURCES = ([[false, null], [true, 5], [false, 5], [true, 6], [false, 6], [true, 7]] as const).map(([removeBackground, cutoutRevision]) => ({ removeBackground, cutoutRevision, originalRevision: null }));
const ALL = SOURCES.flatMap((source) => BRUSHES.map((brush) => readEditState({ ...newEditState(5), source, brush })));
const lit = (s: EditState): EditState => ({ ...s, adjust: { ...s.adjust, brightness: 0.3 } });
const brief = (s: EditState) => `${s.source.removeBackground ? "cut" : "original"} ${s.source.cutoutRevision} ${s.brush.map((k) => `${k.mode} ${k.points}`)}`;

it("meetEdits, all combinations: nothing shows that either of the two didn't show", () => {
  const bad: string[] = [];
  for (const h of ALL) for (const server of ALL) {
    const here = lit(h), met = meetEdits(here, server);
    if (met && SPOTS.some((x) => sees(met.state, x) && !(sees(here, x) && sees(server, x)))) bad.push(`${brief(here)} | ${brief(server)} => ${brief(met.state)}`);
  }
  expect(bad).toEqual([]);
});

it("meetSince, all combinations: what either hid since opening stays hidden, and what both hide", () => {
  const bad: string[] = [];
  for (const opened of ALL) for (const h of ALL) for (const server of ALL) {
    const here = lit(h), met = meetSince(opened, here, server);
    if (met && SPOTS.some((x) => sees(met.state, x) && ((sees(opened, x) && !(sees(here, x) && sees(server, x))) || (!sees(here, x) && !sees(server, x))))) {
      bad.push(`${brief(opened)} : ${brief(here)} | ${brief(server)} => ${brief(met.state)}`);
    }
  }
  expect(bad.length, bad.slice(0, 3).join("\n")).toBe(0);
});

it("still combined without asking: what sellers do every day", () => {
  const start = ALL.find((s) => s.source.removeBackground && s.source.cutoutRevision === 5 && s.brush.length === 0)!;
  const none = ALL[0], tapped = { ...start, source: { ...start.source, cutoutRevision: 6 } };
  const erased = { ...start, brush: [stroke("erase", "p")] }, back = { ...start, brush: [stroke("restore", "p")] };
  const cases: [EditState, EditState, EditState][] = [
    [start, lit(start), tapped], [start, erased, tapped], [start, tapped, lit(start)], [start, back, lit(start)],
    [none, lit(none), start], [none, start, lit(none)], [none, lit(start), start],
  ];
  expect(cases.map(([opened, here, server]) => meetSince(opened, here, server) !== undefined)).toEqual(cases.map(() => true));
});
