import { describe, expect, it } from "vitest";
import { fetchItems, itemsOn } from "./useItems";

// A stand-in server: answers by path, and remembers what was asked
const server = (answers: Record<string, unknown>) => {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    if (!(url in answers)) return { ok: false, json: async () => ({}) };
    const body = answers[url];
    if (body instanceof Error) throw body;
    return { ok: true, json: async () => body };
  };
  return { get, asked };
};
const ITEM = { id: "i1", photo_ids: ["p1"] };

describe("Home asks for items only when the server has them", () => {
  it("Items on: asks and gets them", async () => {
    const s = server({ "/api/rules": { features: { items: true } }, "/api/items": { items: [ITEM] } });
    expect(await fetchItems(s.get, itemsOn(s.get))).toEqual([ITEM]);
    expect(s.asked).toEqual(["/api/rules", "/api/items"]);
  });
  it("Items off: never asks /api/items, so no 404 in the console", async () => {
    const s = server({ "/api/rules": { features: { items: false } } });
    expect(await fetchItems(s.get, itemsOn(s.get))).toBeUndefined();
    expect(s.asked).toEqual(["/api/rules"]);
  });
  it("an older server with no features: no Items, and no /api/items", async () => {
    const s = server({ "/api/rules": { rules: [] } });
    expect(await fetchItems(s.get, itemsOn(s.get))).toBeUndefined();
    expect(s.asked).not.toContain("/api/items");
  });
  it("rules unreadable (offline, or an error): no Items, nothing thrown", async () => {
    const down = server({ "/api/rules": new Error("offline") });
    expect(await fetchItems(down.get, itemsOn(down.get))).toBeUndefined();
    const failing = server({});
    expect(await fetchItems(failing.get, itemsOn(failing.get))).toBeUndefined();
    expect(failing.asked).toEqual(["/api/rules"]);
  });
  it("Items on but the list fails: no Items, nothing thrown", async () => {
    const s = server({ "/api/rules": { features: { items: true } } });
    expect(await fetchItems(s.get, itemsOn(s.get))).toBeUndefined();
  });
});
