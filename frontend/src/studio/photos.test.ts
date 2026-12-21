import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/http";

const api = vi.hoisted(() => ({ uploadFiles: vi.fn(), removeBg: vi.fn(), listImages: vi.fn(), deleteImage: vi.fn() }));
vi.mock("../lib/api", () => api);

const file = (name = "mug.jpg") => new File(["x"], name, { type: "image/jpeg" });
const image = (id: string, nobg?: number) => ({ image_id: id, versions: [], version_revisions: nobg ? { nobg } : {} });
const offline = () => new ApiError("Can't reach the server.", 0);

let storage: Map<string, string>;
/** A fresh copy, as after reloading the page. */
async function openApp() {
  vi.resetModules();
  // Reloading modules would make a second ApiError class that the app doesn't recognize
  vi.doMock("../lib/http", () => ({ ApiError }));
  const module = await import("./photos");
  const store = module.usePhotos;
  return { store, module, photo: (i = 0) => store.getState().photos[i] };
}

beforeEach(() => {
  vi.useFakeTimers();
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  Object.values(api).forEach((mock) => mock.mockReset());
  let id = 0;
  api.uploadFiles.mockImplementation(async () => ({ images: [image(`id${++id}`)] }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows a photo at once, uploads it and removes its background", async () => {
  api.removeBg.mockResolvedValue(image("id1", 1));
  const { store, photo } = await openApp();
  store.getState().add([file()]);
  expect(photo()).toMatchObject({ name: "mug.jpg", status: "uploading" });
  await vi.runAllTimersAsync();
  expect(photo()).toMatchObject({ imageId: "id1", status: "ready", cutoutRevision: 1 });
});

it("removes one background at a time", async () => {
  let running = 0;
  let most = 0;
  api.removeBg.mockImplementation(async (id: string) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 1000));
    running--;
    return image(id, 1);
  });
  const { store } = await openApp();
  store.getState().add([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
  await vi.runAllTimersAsync();
  expect(store.getState().photos.map((p) => p.status)).toEqual(["ready", "ready", "ready"]);
  expect(most).toBe(1);
});

it("picks up the result when the phone dropped the request", async () => {
  api.removeBg.mockRejectedValue(offline());
  api.listImages.mockRejectedValueOnce(offline()).mockResolvedValueOnce([image("id1")]).mockResolvedValue([image("id1", 1)]);
  const { store, photo } = await openApp();
  store.getState().add([file()]);
  await vi.runAllTimersAsync();
  expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
  expect(api.removeBg).toHaveBeenCalledTimes(1);
});

it("says so when the server restarted, and uploads the photo again on Try again", async () => {
  api.removeBg.mockRejectedValueOnce(offline()).mockResolvedValue(image("id2", 1));
  api.listImages.mockResolvedValue([]);
  const { store, photo } = await openApp();
  const [key] = store.getState().add([file()]);
  storage.set(`studio.edit.${key}`, JSON.stringify({ state: { adjust: { brightness: 0.5 } }, base: 4, unsent: false }));
  await vi.runAllTimersAsync();
  expect(photo()).toMatchObject({ status: "failed", imageId: undefined });
  expect(photo().error).toContain("server restarted");
  store.getState().retry(key);
  await vi.runAllTimersAsync();
  expect(photo()).toMatchObject({ status: "ready", imageId: "id2" });
  // The new upload has no saved edits yet, so they are sent again
  expect(JSON.parse(storage.get(`studio.edit.${key}`)!)).toMatchObject({ state: { adjust: { brightness: 0.5 } }, base: 0, unsent: true });
});

it("stops waiting after half a minute when the server stays away", async () => {
  api.removeBg.mockRejectedValue(offline());
  api.listImages.mockRejectedValue(offline());
  const { store, photo } = await openApp();
  store.getState().add([file()]);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(photo()).toMatchObject({ status: "failed", imageId: "id1" });
  expect(photo().error).toContain("stopped responding");
});

it("waits for a removal that was running before a reload instead of starting another", async () => {
  api.removeBg.mockReturnValue(new Promise(() => {}));
  const first = await openApp();
  first.store.getState().add([file()]);
  await vi.advanceTimersByTimeAsync(5000);
  api.removeBg.mockClear();
  api.listImages.mockResolvedValueOnce([image("id1")]).mockResolvedValue([image("id1", 1)]);
  const second = await openApp();
  await second.store.getState().load();
  await vi.runAllTimersAsync();
  expect(second.photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
  expect(api.removeBg).not.toHaveBeenCalled();
});

it("tells you when saved photos are gone after a reload", async () => {
  api.removeBg.mockResolvedValue(image("id1", 1));
  const first = await openApp();
  first.store.getState().add([file()]);
  await vi.runAllTimersAsync();
  api.listImages.mockResolvedValue([]);
  const second = await openApp();
  await second.store.getState().load();
  expect(second.store.getState().photos).toEqual([]);
  expect(second.store.getState().problem).toBe("The server no longer has 1 of your photos. Please add it again.");
});

it("explains an unusable file and drops it from the list", async () => {
  api.uploadFiles.mockResolvedValue({ images: [], problem: "Couldn't add 1 of 1 files." });
  const { store } = await openApp();
  store.getState().add([file("a.heic")]);
  await vi.runAllTimersAsync();
  expect(store.getState()).toMatchObject({ photos: [], problem: "Couldn't add 1 of 1 files." });
});

describe("keeping the background", () => {
  /** A removal that ends when told to. */
  const slowRemoval = () => {
    let finish = () => {};
    api.removeBg.mockImplementation((id: string) => new Promise((resolve) => {
      finish = () => resolve(image(id, 1));
    }));
    return () => finish();
  };

  it("ignores a result that arrives after Stop, until removal is turned on again", async () => {
    const finish = slowRemoval();
    const { store, photo } = await openApp();
    const [key] = store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(10);
    store.getState().keepBackground(key);
    finish();
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", heldCutout: 1 });
    expect(photo().cutoutRevision).toBeUndefined();
    expect(store.getState().finished).toBeUndefined();
    store.getState().retry(key);
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
    expect(api.removeBg).toHaveBeenCalledTimes(1);
  });

  it("goes back to waiting when removal is turned on while the server still works", async () => {
    const finish = slowRemoval();
    const { store, photo } = await openApp();
    const [key] = store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(10);
    store.getState().keepBackground(key);
    store.getState().retry(key);
    expect(photo().status).toBe("removing");
    finish();
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
    expect(api.removeBg).toHaveBeenCalledTimes(1);
  });

  it("takes a waiting photo out of the line and counts who is ahead", async () => {
    const finish = slowRemoval();
    const { store, module } = await openApp();
    const [, second, third] = store.getState().add([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
    await vi.advanceTimersByTimeAsync(10);
    const ahead = () => module.photosAhead(store.getState().photos, store.getState().photos.find((p) => p.key === third)!);
    expect(ahead()).toBe(2);
    store.getState().keepBackground(second);
    expect(ahead()).toBe(1);
    finish();
    await vi.advanceTimersByTimeAsync(10);
    finish();
    await vi.runAllTimersAsync();
    expect(api.removeBg.mock.calls.map(([id]) => id)).toEqual(["id1", "id3"]);
  });
});

describe("a server that reports its progress", () => {
  const working = { ...image("id1"), processing: true, error: null };
  const interrupted = { ...image("id1"), processing: false, error: { code: "interrupted", message: "Stopped.", retryable: true } };

  it("asks again when a restart interrupted the removal", async () => {
    api.removeBg.mockRejectedValueOnce(offline()).mockResolvedValue(image("id1", 1));
    api.listImages.mockResolvedValueOnce([working]).mockResolvedValue([interrupted]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
    expect(api.removeBg).toHaveBeenCalledTimes(2);
  });

  it("gives up on a photo that stops the server every time", async () => {
    api.removeBg.mockRejectedValue(offline());
    api.listImages.mockResolvedValue([interrupted]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "failed" });
    expect(photo().error).toContain("keeps stopping");
    expect(api.removeBg).toHaveBeenCalledTimes(3);
  });

  it("explains a wait for memory and carries on by itself", async () => {
    api.removeBg.mockRejectedValueOnce(new ApiError("Not enough memory right now.", 503, { retryAfterMs: 5000 })).mockResolvedValue(image("id1", 1));
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(photo()).toMatchObject({ status: "removing", note: "Not enough memory right now." });
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", note: undefined });
  });

  it("treats already_processing as good news and waits", async () => {
    api.listImages.mockResolvedValueOnce([image("id1")]).mockResolvedValueOnce([working]).mockResolvedValue([image("id1", 1)]);
    api.removeBg.mockRejectedValue(new ApiError("Already running.", 409, { code: "already_processing" }));
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
    expect(api.removeBg).toHaveBeenCalledTimes(1);
  });

  it("never asks twice for a photo the server is already working on", async () => {
    api.listImages.mockResolvedValueOnce([working]).mockResolvedValueOnce([working]).mockResolvedValue([image("id1", 1)]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready" });
    expect(api.removeBg).not.toHaveBeenCalled();
  });

  it("keeps waiting past five minutes while the server says it is working", async () => {
    api.listImages.mockResolvedValue([{ ...working, waiting_reason: "low_memory" }]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(7 * 60_000);
    expect(photo()).toMatchObject({ status: "removing", note: "Waiting for free memory on the computer." });
    api.listImages.mockResolvedValue([image("id1", 1)]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(photo()).toMatchObject({ status: "ready", note: undefined });
  });

  it("gives up on memory after five minutes counted from the first request", async () => {
    api.listImages.mockResolvedValue([image("id1")]);
    // Each request is held for two minutes before it fails
    api.removeBg.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 120_000));
      throw new ApiError("Not enough memory.", 503, { code: "low_memory", retryAfterMs: 60_000 });
    });
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
    expect(photo()).toMatchObject({ status: "failed", error: "Not enough memory." });
    expect(api.removeBg).toHaveBeenCalledTimes(2);
  });

  it("finds the cutout even when the phone never hears about the lost request", async () => {
    api.removeBg.mockReturnValue(new Promise(() => {}));
    api.listImages.mockResolvedValueOnce([image("id1")]).mockResolvedValueOnce([working]).mockResolvedValue([{ ...image("id1", 1), processing: false }]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(photo()).toMatchObject({ status: "removing", safe: true });
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1, safe: undefined });
    expect(api.removeBg).toHaveBeenCalledTimes(1);
  });

  it("doesn't promise anything while the photo only waits for memory", async () => {
    api.removeBg.mockReturnValue(new Promise(() => {}));
    api.listImages.mockResolvedValueOnce([image("id1")]).mockResolvedValue([{ ...working, waiting_reason: "low_memory" }]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(photo()).toMatchObject({ safe: false, note: "Waiting for free memory on the computer." });
  });

  it("checks once more after the phone slept past the time limit", async () => {
    let drop = () => {};
    api.removeBg.mockImplementation(() => new Promise((_, reject) => {
      drop = () => reject(offline());
    }));
    api.listImages.mockResolvedValueOnce([image("id1")]).mockResolvedValue([{ ...image("id1", 1), processing: false }]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(10);
    vi.setSystemTime(Date.now() + 20 * 60_000); // Timers stand still while the phone sleeps
    drop();
    await vi.advanceTimersByTimeAsync(10);
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
  });

  it("recovers a failed photo when the person comes back", async () => {
    const page = new EventTarget();
    vi.stubGlobal("document", Object.assign(page, { visibilityState: "visible" }));
    api.removeBg.mockRejectedValue(offline());
    api.listImages.mockRejectedValue(offline());
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(photo().status).toBe("failed");
    api.listImages.mockResolvedValue([{ ...image("id1", 1), processing: false }]);
    page.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10);
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
    expect(api.removeBg).toHaveBeenCalledTimes(1);
  });
});
