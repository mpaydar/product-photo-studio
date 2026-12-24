import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useConnection } from "../lib/connection";
import { openPicture } from "./pictures";

/** Every picture asked for, in order: each settles when the test says so. */
let asked: { resolve: () => void; reject: () => void }[];
let answer: () => Promise<Response>;
const settle = () => vi.advanceTimersByTimeAsync(1);
function open(source: string | Blob = "/api/images/a?size=preview") {
  const on = { opened: vi.fn(), failed: vi.fn(), waiting: vi.fn() };
  return { ...on, stop: openPicture(source, 1600, undefined, on) };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
  asked = [];
  answer = async () => new Response("x");
  useConnection.setState({ down: undefined });
  vi.stubGlobal("Image", class {
    src = "";
    naturalWidth = 800;
    naturalHeight = 600;
    decode() { return new Promise<void>((resolve, reject) => asked.push({ resolve, reject: () => reject(new Error("no")) })); }
  });
  vi.stubGlobal("fetch", vi.fn(() => answer()));
});
afterEach(async () => {
  answer = async () => new Response("x");
  await vi.advanceTimersByTimeAsync(10_000); // the connection's own looks end
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const noNetwork = async () => { throw new TypeError("Failed to fetch"); };

it("opens a picture without another word", async () => {
  const p = open();
  asked[0].resolve();
  await settle();
  expect(p.opened).toHaveBeenCalledOnce();
  expect(p.waiting).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("waits when the connection is gone, and opens it once that's back", async () => {
  const p = open();
  answer = noNetwork;
  asked[0].reject();
  await settle();
  expect(p.waiting).toHaveBeenCalled();
  expect(p.failed).not.toHaveBeenCalled();
  answer = async () => new Response("ok");
  await vi.advanceTimersByTimeAsync(5000);
  expect(asked).toHaveLength(2);
  asked[1].resolve();
  await settle();
  expect(p.opened).toHaveBeenCalledOnce();
});

it("asks again after an interruption when the first request just hangs", async () => {
  const p = open();
  useConnection.setState({ down: "offline" });
  expect(p.waiting).toHaveBeenCalled();
  const { reachable } = await import("../lib/connection");
  reachable();
  await settle();
  // Past the browser's cache, where it would wait behind the one that hangs
  expect(fetch).toHaveBeenLastCalledWith("/api/images/a?size=preview", { cache: "no-store" });
  expect(asked).toHaveLength(2);
  asked[1].resolve();
  await settle();
  asked[0].resolve();
  await settle();
  expect(p.opened).toHaveBeenCalledOnce();
});

it("tries once more after a hiccup, then says it can't be opened", async () => {
  const p = open();
  asked[0].reject();
  await settle();
  expect(asked).toHaveLength(2);
  asked[1].reject();
  await settle();
  expect(asked).toHaveLength(2);
  expect(p.failed).toHaveBeenCalledOnce();
});

it("waits when the connection goes in the middle of the picture", async () => {
  const p = open();
  answer = async () => ({ ok: true, status: 200, blob: () => Promise.reject(new TypeError("network error")) }) as unknown as Response;
  asked[0].reject();
  await settle();
  expect(p.waiting).toHaveBeenCalled();
  expect(p.failed).not.toHaveBeenCalled();
});

it("doesn't wait for a picture the server says is gone", async () => {
  const p = open();
  answer = async () => new Response("{}", { status: 404 });
  asked[0].reject();
  await settle();
  expect(p.failed).toHaveBeenCalledOnce();
  expect(p.waiting).not.toHaveBeenCalled();
});

it("fails at once for a picked file that isn't a picture", async () => {
  const p = open(new Blob(["x"]));
  asked[0].reject();
  await settle();
  expect(p.failed).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

it("does nothing more once it isn't wanted", async () => {
  const p = open();
  answer = noNetwork;
  p.stop();
  asked[0].reject();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(asked).toHaveLength(1);
  expect(p.failed).not.toHaveBeenCalled();
  expect(p.opened).not.toHaveBeenCalled();
});
