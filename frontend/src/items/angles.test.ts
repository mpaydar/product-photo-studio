import { expect, it } from "vitest";
import { angleCard, nextLine, nextTitle } from "./angles";
import { walkFor, type Item } from "./shots";

const walk = walkFor("laptop");
const item = (placed: string[], category: string | null = "laptop"): Item => ({
  id: "i", title: "", category, guess: null, revision: 1,
  photo_ids: ["main", ...placed.map((_, i) => `p${i}`)],
  shots: { main: { shot_id: walkFor(category)[0].id, shot_index: null }, ...Object.fromEntries(placed.map((id, i) => [`p${i}`, { shot_id: id, shot_index: null }])) },
});

it("the next shot of the walk, one at a time, with why now on the first card and how after", () => {
  const card = angleCard(item([]));
  expect(card).toMatchObject({ kind: "next", shot: walk[1], at: 2, total: walk.length });
  if (card.kind !== "next") throw 0;
  expect(nextTitle(card)).toBe(`Next: ${walk[1].title}`);
  expect(nextLine(card, true)).toBe(`While we work \u00b7 Shot 2 of ${walk.length}`);
  expect(nextLine(card, false)).toBe(`${walk[1].hint.replace(/\.$/, "")} \u00b7 Shot 2 of ${walk.length}`);
  expect(angleCard(item([walk[1].id]))).toMatchObject({ shot: walk[2], at: 3 });
});

it("skipped shots wait; an unknown category asks for another angle", () => {
  expect(angleCard(item([]), new Set([walk[1].id]))).toMatchObject({ shot: walk[2] });
  const none = angleCard(item([], null));
  if (none.kind !== "next") throw 0;
  expect(nextTitle(none)).toBe("Next: another angle");
});

it("after the last: what's done and what's missing; Take the missing goes through only those", () => {
  const most = walk.slice(1).filter((_, i) => i !== 2).map((s) => s.id);
  const all = new Set(walk.map((s) => s.id));
  const summary = angleCard(item(most), all);
  expect(summary).toMatchObject({ kind: "summary", total: walk.length, missing: [walk[3]] });
  if (summary.kind !== "summary") throw 0;
  expect(summary.done).toHaveLength(walk.length - 1);
  expect(angleCard(item(most), new Set(), [walk[3].id])).toMatchObject({ kind: "next", shot: walk[3] });
  expect(angleCard(item(walk.slice(1).map((s) => s.id)))).toMatchObject({ kind: "summary", missing: [] });
});

it("the server's newer categories: the general list and their label, before wear", () => {
  for (const c of ["ram", "ssd", "graphics_card", "desktop", "charger"]) {
    const ids = walkFor(c).map((s) => s.id);
    expect(ids.at(-1)).toBe("general.label");
    expect(ids).toEqual([...walkFor(null).map((s) => s.id), "general.label"]);
  }
  expect(walkFor(null).map((s) => s.id)).not.toContain("general.label");
});

it("an item's main photo with no shot yet is its first shot: the card starts at shot 2", () => {
  const loose: Item = { id: "i", title: "", category: null, guess: null, revision: 1, photo_ids: ["main"], shots: {} };
  expect(angleCard(loose)).toMatchObject({ kind: "next", at: 2, shot: walkFor(null)[1] });
});

it("label shots say the serial is hidden for us to try; others don't", async () => {
  const { isLabelShot, listFor } = await import("./shots");
  const labels = ["laptop", "console", "headphones", "monitor", "ram"].flatMap((c) => listFor(c).filter(isLabelShot).map((s) => s.id));
  expect(labels).toEqual(["laptop.underside-label", "console.model-label", "headphones.serial-location", "desktop_monitor.back-label", "general.label"]);
  expect(listFor("laptop").filter(isLabelShot).length).toBe(1);
  const { readFileSync } = await import("node:fs");
  expect(readFileSync(new URL("./shotLists.json", import.meta.url), "utf8")).not.toContain("We'll cover");
});
