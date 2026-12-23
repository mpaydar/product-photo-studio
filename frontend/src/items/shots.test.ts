import { describe, expect, it } from "vitest";
import { allShots, isWear, kicker, listFor, listingOrder, nextShot, progress, readiness, walkFor, type Item } from "./shots";
import { orderedChoices, sureCategory } from "./CategoryPicker";
import { facebookExtra, facebookPhotos } from "./facebookChoice";
import general from "./generalShots.json";
import lists from "./shotLists.json";

const item = (category: string | null, shots: Record<string, string | [string, number]> = {}, more: Partial<Item> = {}): Item => ({
  id: "i", title: "", category, guess: null, revision: 1,
  photo_ids: Object.keys(shots).length ? Object.keys(shots) : ["p0"],
  shots: Object.fromEntries(Object.entries(shots).map(([p, s]) => [p, typeof s === "string" ? { shot_id: s, shot_index: null } : { shot_id: s[0], shot_index: s[1] }])),
  ...more,
});

describe("the shot lists", () => {
  it("are Market research's 72 shots, and every one has seller words", () => {
    expect(Object.values(lists.categories).flat()).toHaveLength(72);
    for (const shot of allShots()) {
      expect(shot.title, shot.id).toBeTruthy();
      expect(shot.hint, shot.id).toBeTruthy();
      expect(shot.chip.length, shot.id).toBeGreaterThan(0);
      expect(shot.chip.length, `${shot.id}: ${shot.chip}`).toBeLessThanOrEqual(12);
    }
  });
  it("carry no research tags, such as [U] or [S], in any text", () => {
    const shots = [...Object.values(lists.categories).flat(), ...general.shots];
    const tagged = shots.flatMap((shot) => Object.entries(shot).flatMap(([field, text]) =>
      [text].flat().some((t) => typeof t === "string" && /\[[^\]]*\]/.test(t)) ? [`${shot.id} ${field}`] : []));
    expect(tagged).toEqual([]);
  });
  it("have unique ids", () => {
    const ids = allShots().map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("laptop: 10 shots, a walk of 9, wear never in the walk", () => {
    expect(listFor("laptop")).toHaveLength(10);
    expect(walkFor("laptop")).toHaveLength(9);
    expect(walkFor("laptop").some(isWear)).toBe(false);
    expect(isWear(listFor("laptop").at(-1)!)).toBe(true);
  });
  it("console starts with everything included, together", () => {
    expect(listFor("console")[0].id).toBe("console.bundle-all");
  });
  it("an unknown category gets the general four, and the listing's monitor its own list", () => {
    expect(listFor(null).map((s) => s.title)).toEqual(["Front, face-on", "All sides", "What's included", "Any wear"]);
    expect(listFor("other")).toEqual(listFor(null));
    expect(listFor("monitor")[0].id).toBe("desktop_monitor.main-screen-on");
  });
});

describe("an item's walk", () => {
  it("counts walk shots with a photo, not wear", () => {
    expect(progress(item("laptop", { a: "laptop.main-screen-on", b: "laptop.lid-closed", c: ["laptop.flaw", 0] }))).toEqual({ done: 2, total: 9 });
  });
  it("goes to the first open shot, skips skipped ones, then comes back to them, then asks about wear", () => {
    const it2 = item("laptop", { a: "laptop.main-screen-on" });
    expect(nextShot(it2)).toMatchObject({ kind: "shot", shot: { id: "laptop.keyboard-trackpad" } });
    expect(nextShot(it2, new Set(["laptop.keyboard-trackpad"]))).toMatchObject({ shot: { id: "laptop.lid-closed" } });
    const all = Object.fromEntries(walkFor("laptop").map((s, i) => [`p${i}`, s.id]));
    delete all.p1;
    // Only the skipped one is left: it comes back
    expect(nextShot(item("laptop", all), new Set(["laptop.keyboard-trackpad"]))).toMatchObject({ shot: { id: "laptop.keyboard-trackpad" } });
    const full = Object.fromEntries(walkFor("laptop").map((s, i) => [`p${i}`, s.id]));
    expect(nextShot(item("laptop", full))).toEqual({ kind: "wear" });
    expect(nextShot(item("laptop", full, { no_wear: true }))).toBeNull();
    expect(nextShot(item("laptop", { ...full, w: ["laptop.flaw", 0] }))).toBeNull();
  });
  it("readiness counts required shots only", () => {
    const required = listFor("laptop").filter((s) => s.required).length;
    const base = item("laptop", { a: "laptop.main-screen-on" });
    expect(readiness(base)).toEqual({ done: 1, total: required });
    // An optional shot never moves it
    expect(readiness(item("laptop", { a: "laptop.main-screen-on", b: "laptop.keyboard-trackpad" }))).toEqual({ done: 1, total: required });
    expect(readiness(item("laptop", { a: "laptop.main-screen-on" }, { no_wear: true }))).toEqual({ done: 2, total: required });
  });
  it("orders the listing by shot, wear last by index, the rest after, main first", () => {
    const order = listingOrder(item("laptop", {
      main: "laptop.main-screen-on", w2: ["laptop.flaw", 2], loose: "", lid: "laptop.lid-closed", w1: ["laptop.flaw", 1], kb: "laptop.keyboard-trackpad",
    }));
    expect(order).toEqual(["main", "kb", "lid", "w1", "w2", "loose"]);
  });
  it("keeps the seller's own order once they arranged it", () => {
    const it2 = item("laptop", { lid: "laptop.lid-closed", main: "laptop.main-screen-on" }, { custom_order: true });
    expect(listingOrder(it2)).toEqual(["lid", "main"]);
  });
  it("says where a shot is in the walk", () => {
    const it2 = item("laptop");
    expect(kicker(it2, walkFor("laptop")[2])).toBe("Shot 3 of 9 \u00b7 Required");
    expect(kicker(it2, walkFor("laptop")[1])).toBe("Shot 2 of 9 \u00b7 Optional");
    expect(kicker(it2, walkFor("laptop").find((s) => s.id === "laptop.battery-health")!)).toBe("Shows it works \u00b7 optional");
  });
});

describe("angle drawings", async () => {
  const { hasDrawing } = await import("./AngleDrawing");
  it("every shot's angle has a drawing", () => {
    for (const shot of allShots()) expect(hasDrawing(shot.angle), `${shot.id}: ${shot.angle}`).toBe(true);
  });
});

describe("Facebook's 7", async () => {
  const { facebookPick } = await import("./shots");
  const full = (category: string, extra: Record<string, string | [string, number]> = {}) =>
    item(category, { ...Object.fromEntries(walkFor(category).map((s) => [s.id.split(".")[1], s.id])), ...extra });
  it("laptop with wear: main, lid, battery, two close-ups, underside, charger, in listing order", () => {
    const it2 = full("laptop", { w1: ["laptop.flaw", 0], w2: ["laptop.flaw", 1], w3: ["laptop.flaw", 2] });
    const pick = facebookPick(it2);
    expect(new Set(pick)).toEqual(new Set(["main-screen-on", "lid-closed", "battery-health", "w1", "w2", "underside-label", "charger"]));
    expect(pick).toEqual(listingOrder(it2).filter((id) => pick.includes(id)));
  });
  it("phone without wear: main, back, battery, edges, box, bottom port, about", () => {
    const pick = facebookPick(full("phone"));
    expect(new Set(pick)).toEqual(new Set(["main-screen-on", "back-cameras", "battery-health", "edges", "box-accessories", "bottom-port", "settings-about"]));
  });
  it("is never more than 7, and No visible wear leaves close-ups out", () => {
    for (const category of Object.keys(lists.categories)) expect(facebookPick(full(category)).length).toBeLessThanOrEqual(7);
    expect(facebookPick(item("laptop", { a: "laptop.main-screen-on" }))).toEqual(["a"]);
  });
  it("is the seller's own first 7 once they arranged them", () => {
    const it2 = { ...full("laptop"), custom_order: true };
    expect(facebookPick(it2)).toEqual(it2.photo_ids.slice(0, 7));
  });
});

describe("category guess (B3, Accuracy's bars)", () => {
  it("uses only a sure laptop or monitor", () => {
    expect(sureCategory({ category: "laptop", score: 0.7 })).toBe("laptop");
    expect(sureCategory({ category: "laptop", score: 0.69 })).toBeNull();
    expect(sureCategory({ category: "monitor", score: 0.8 })).toBe("monitor");
    expect(sureCategory({ category: "desktop_monitor", score: 0.85 })).toBe("monitor");
    expect(sureCategory({ category: "monitor", score: 0.79 })).toBeNull();
    expect(sureCategory({ category: "phone", score: 0.99 })).toBeNull();
    expect(sureCategory(null)).toBeNull();
  });
  it("puts the last-used category first, Something else stays last", () => {
    expect(orderedChoices("camera")[0].value).toBe("camera");
    expect(orderedChoices("camera")).toHaveLength(9);
    expect(orderedChoices("other")[8].value).toBe("other");
    expect(orderedChoices(null)[0].value).toBe("laptop");
  });
});

describe("Facebook photos (B9)", () => {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];
  const item = { id: "it1", revision: 1, title: "", category: null, guess: null, photo_ids: ids, shots: {} } as unknown as Item;
  it("without a choice: 7, the rest extra, nothing dropped", () => {
    store.clear();
    expect(facebookPhotos(item)).toHaveLength(7);
    expect([...facebookPhotos(item), ...facebookExtra(item)].sort()).toEqual(ids);
  });
  it("the seller's choice, in listing order, forgetting photos no longer there", () => {
    store.set("studio.item.facebook.it1", JSON.stringify(["i", "b", "gone"]));
    expect(facebookPhotos(item)).toEqual(["b", "i"]);
    expect(facebookExtra(item)).toHaveLength(7);
  });
});

describe("order laid over a newer copy (409 retry)", async () => {
  const { orderOnto } = await import("./api");
  it("keeps the asked order, drops gone photos, adds new ones last", () => {
    expect(orderOnto(["n", "a", "gone", "b"], ["a", "b", "n", "new"])).toEqual(["n", "a", "b", "new"]);
  });
});
