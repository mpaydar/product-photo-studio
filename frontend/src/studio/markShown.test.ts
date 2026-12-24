import { afterEach, expect, it, vi } from "vitest";
import { markShown } from "./textRead";

afterEach(() => vi.unstubAllGlobals());

it("tells the server which finds were shown again, or hidden again; quiet when it can't", async () => {
  const server = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ shown: ["c1"] }), { status: 200, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", server);
  await markShown("img 1", ["c1"]);
  await markShown("img 1", ["c2"], false);
  await markShown("img 1", []);
  expect(server.mock.calls.map(([u, init]) => [u, JSON.parse(String(init?.body))])).toEqual([
    ["/api/images/img%201/text/shown", { ids: ["c1"], shown: true }],
    ["/api/images/img%201/text/shown", { ids: ["c2"], shown: false }],
  ]);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  await expect(markShown("img1", ["c1"])).resolves.toBeUndefined();
});
