import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { uploadShot } from "../items/api";
import { uploadFiles } from "../lib/api";
import { replacePhoto } from "../studio/server";
import { depthOf, giveDepth } from "./depth";

const photo = (name = "camera-1.jpg") => new File(["x"], name, { type: "image/jpeg" });
const depth = () => ({ map: new Blob([new Uint8Array(8)]), info: { v: 1, width: 2, height: 2, from: "stream", dt_ms: 20 } });
let sent: FormData[];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal("fetch", async (_: string, init?: RequestInit) => {
    if (init?.body instanceof FormData) sent.push(init.body);
    return new Response(JSON.stringify({ images: [{ image_id: "a" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  // Retake reports the bytes sent, so it goes by XMLHttpRequest
  vi.stubGlobal("XMLHttpRequest", class {
    upload = {}; status = 200; responseText = "{}"; response = "{}"; onload?: () => void; onloadend?: () => void;
    open() {} setRequestHeader() {} getResponseHeader() { return "application/json"; }
    send(f: FormData) { sent.push(f); setTimeout(() => { this.onload?.(); this.onloadend?.(); }); }
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it("goes with its photo in every way a photo is sent, and with that one only", async () => {
  const file = photo();
  giveDepth(file, depth());
  await uploadFiles([file]);
  await uploadShot("item", file, {});
  void replacePhoto("a", file, 0, () => undefined).catch(() => undefined);
  expect(sent).toHaveLength(3);
  for (const form of sent) {
    expect((form.get("depth") as Blob).size).toBe(8);
    expect(JSON.parse(form.get("depth_info") as string)).toMatchObject({ width: 2, from: "stream" });
  }
  // The server takes no depth for several photos at once
  await uploadFiles([file, photo("b.jpg")]);
  expect(sent[3].has("depth")).toBe(false);
});

it("without depth an upload is as it was: no field at all", async () => {
  giveDepth(photo(), undefined);
  await uploadFiles([photo()]);
  expect([...sent[0].keys()]).toEqual(["files"]);
});

/** Just enough of a browser's store: requests that succeed at once, or fail for the keys told. */
function store(full: (key: string) => boolean = () => false) {
  const all = new Map<string, unknown>();
  const db = { transaction: () => {
    const tx: Record<string, unknown> = {};
    const did = (f: () => unknown, bad = false) => {
      const request = { result: bad ? undefined : f(), error: bad ? new Error("full") : null };
      setTimeout(() => (tx[bad ? "onabort" : "oncomplete"] as () => void)());
      return request;
    };
    return Object.assign(tx, { objectStore: () => ({ put: (v: unknown, k: string) => did(() => all.set(k, v), full(k)), get: (k: string) => did(() => all.get(k)), delete: (k: string) => did(() => all.delete(k)) }) });
  } };
  vi.stubGlobal("indexedDB", { open: () => { const r = { result: db } as { result: unknown; onsuccess?: () => void }; setTimeout(() => r.onsuccess?.()); return r; } });
  return all;
}
const kept = async () => { vi.resetModules(); return { files: await import("../studio/keptFiles"), depths: await import("./depth") }; };

it("a photo waiting for the server keeps its map over a reload, and both go together", async () => {
  const all = store(), before = await kept(), file = photo();
  before.depths.giveDepth(file, depth());
  await before.files.putFile("k", file);
  const after = await kept(), back = new File([file], file.name);
  all.set("k", back); // a reload gives another object
  const got = await after.files.getFile("k");
  expect(after.depths.depthOf(got!)?.info).toMatchObject({ width: 2 });
  await after.files.dropFile("k");
  expect(all.size).toBe(0);
});

it("no room for the map: the photo is kept all the same", async () => {
  const all = store((k) => k.endsWith(".depth")), { files, depths } = await kept(), file = photo();
  depths.giveDepth(file, depth());
  await files.putFile("k", file);
  expect([...all.keys()]).toEqual(["k"]);
  expect(depthOf(photo())).toBeUndefined();
});
