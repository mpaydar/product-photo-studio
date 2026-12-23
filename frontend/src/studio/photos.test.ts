import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../lib/http";

const api = vi.hoisted(() => ({ uploadFiles: vi.fn(), removeBg: vi.fn(), listImages: vi.fn(), deleteImage: vi.fn(), restoreImage: vi.fn() }));
vi.mock("../lib/api", () => api);
const server = vi.hoisted(() => ({ queueCutout: vi.fn(), stopCutout: vi.fn(), setOriginalStamp: vi.fn() }));
vi.mock("./server", () => server);
const files = vi.hoisted(() => ({ putFile: vi.fn(), getFile: vi.fn(), dropFile: vi.fn() }));
vi.mock("./keptFiles", () => files);
// Deleted photos forget their listing drafts; that store needs a browser
vi.mock("../listing/listings", () => ({ useListings: { getState: () => ({ forget: () => undefined }) } }));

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
  Object.values(server).forEach((mock) => mock.mockReset());
  // Without page locks a page left behind counts as closed
  vi.stubGlobal("navigator", {});
  const kept = new Map<string, File>();
  files.putFile.mockReset().mockImplementation(async (k: string, f: File) => void kept.set(k, f));
  files.getFile.mockReset().mockImplementation(async (k: string) => kept.get(k));
  files.dropFile.mockReset().mockImplementation(async (k: string) => void kept.delete(k));
  // Most tests are about older servers, which have no queue
  server.queueCutout.mockRejectedValue(new ApiError("Not Found", 404));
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
  expect(second.store.getState().problem).toBe("1 photo is no longer here: deleted on another device, or kept past their 7 days.");
});

it("lists photos added on another device, newest first, and starts no cutout for them", async () => {
  api.listImages.mockResolvedValue([
    { ...image("older", 3), filename: "phone-1.jpg", width: 800, height: 600 },
    { image_id: "kept-whole", filename: "phone-2.jpg", url: "", versions: [], version_revisions: {}, processing: false },
  ]);
  const { store } = await openApp();
  await store.getState().load();
  expect(store.getState().photos.map((p) => [p.name, p.status, p.cutoutRevision ?? null, !!p.stopped])).toEqual([
    ["phone-2.jpg", "ready", null, true],
    ["phone-1.jpg", "ready", 3, false],
  ]);
  expect(store.getState().problem).toBeUndefined();
  await vi.runAllTimersAsync();
  expect(api.removeBg).not.toHaveBeenCalled();
});

it("doesn't list a photo twice when the list is looked at again while its cutout runs", async () => {
  api.removeBg.mockImplementation(() => new Promise(() => {}));
  const { store } = await openApp();
  api.listImages.mockResolvedValue([]);
  await store.getState().load();
  store.getState().add([file("laptop.jpg")]);
  await vi.advanceTimersByTimeAsync(10);
  const [photo] = store.getState().photos;
  expect(photo).toMatchObject({ status: "removing" });
  // Back to the page (focus): the server lists this same photo, still processing
  api.listImages.mockResolvedValue([{ ...image(photo.imageId!), filename: "laptop.jpg", processing: true }]);
  await store.getState().refresh();
  expect(store.getState().photos.map((p) => p.key)).toEqual([photo.key]);
  expect(api.removeBg).toHaveBeenCalledTimes(1);
});

it("doesn't list a batch twice when the seller opens one photo mid-batch and comes back", async () => {
  api.removeBg.mockImplementation(() => new Promise(() => {}));
  const { store } = await openApp();
  api.listImages.mockResolvedValue([]);
  await store.getState().load();
  store.getState().add([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
  await vi.advanceTimersByTimeAsync(10);
  const photos = store.getState().photos;
  // One is having its background removed, the others wait their turn
  expect(photos.map((p) => p.status).sort()).toEqual(["removing", "waiting", "waiting"]);
  // Back on All photos: the server lists all three, still processing
  api.listImages.mockResolvedValue(photos.map((p) => ({ ...image(p.imageId!), filename: p.name, processing: true })));
  await store.getState().refresh();
  expect(store.getState().photos.map((p) => p.key).sort()).toEqual(photos.map((p) => p.key).sort());
  expect(api.removeBg).toHaveBeenCalledTimes(1);
});

it("doesn't list a photo twice when it was added while the list was loading", async () => {
  // Every look at the list waits until the test answers
  const waiting: ((images: unknown[]) => void)[] = [];
  const answer = (images: unknown[]) => waiting.splice(0).forEach((resolve) => resolve(images));
  api.listImages.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
  const { store } = await openApp();
  const loading = store.getState().load();
  store.getState().add([file("a.jpg")]);
  await vi.advanceTimersByTimeAsync(10);
  const [photo] = store.getState().photos;
  answer([{ ...image(photo.imageId!), filename: "a.jpg", processing: true }]);
  await loading;
  expect(store.getState().photos.map((p) => p.key)).toEqual([photo.key]);
});

it("doesn't bring a deleted photo back while its delete waits for the editor's last save", async () => {
  const { store } = await openApp();
  const listed = [{ ...image("gone"), filename: "laptop.jpg" }];
  api.listImages.mockResolvedValue(listed);
  await store.getState().load();
  const [photo] = store.getState().photos;
  // The last save hasn't answered, so the delete isn't sent yet and the server still lists the photo
  void store.getState().removeMany([photo.key], new Promise(() => {}));
  await store.getState().refresh();
  expect(store.getState().photos).toEqual([]);
});

it("waits for an upload's id before looking at the server's list", async () => {
  api.uploadFiles.mockImplementation(() => new Promise(() => {}));
  const { store } = await openApp();
  api.listImages.mockResolvedValue([]);
  await store.getState().load();
  store.getState().add([file("laptop.jpg")]);
  await vi.advanceTimersByTimeAsync(10);
  api.listImages.mockResolvedValue([{ ...image("on-server"), filename: "laptop.jpg", processing: true }]);
  await store.getState().refresh();
  expect(store.getState().photos.map((p) => p.name)).toEqual(["laptop.jpg"]);
});

describe("the order after a reload", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 11, 22, 20, 0, s)).toISOString();
  it("shows the newest batch first, each in the order it was picked", async () => {
    const { module } = await openApp();
    const list = [
      { id: "a1", created_at: at(0) }, { id: "a2", created_at: at(5) },
      { id: "b1", created_at: at(200) }, { id: "b2", created_at: at(210) }, { id: "b3", created_at: at(215) },
    ];
    expect(module.homeOrder(list).map((x) => x.id)).toEqual(["b1", "b2", "b3", "a1", "a2"]);
  });
  it("keeps the order this page showed while adding", async () => {
    api.removeBg.mockImplementation(() => new Promise(() => {}));
    const { store } = await openApp();
    api.listImages.mockResolvedValue([]);
    await store.getState().load();
    store.getState().add([file("hero.jpg"), file("back.jpg"), file("label.jpg")]);
    await vi.advanceTimersByTimeAsync(10);
    const before = store.getState().photos.map((p) => p.name);
    expect(before).toEqual(["hero.jpg", "back.jpg", "label.jpg"]);
    // A reload: the server's list, oldest first, sent seconds apart
    const listed = store.getState().photos.map((p, i) => ({ ...image(p.imageId!), filename: p.name, created_at: at(i * 3), processing: true }));
    const { store: again } = await openApp();
    api.listImages.mockResolvedValue(listed);
    await again.getState().load();
    expect(again.getState().photos.map((p) => p.name)).toEqual(before);
  });
  it("keeps two adds seconds apart as shown, and puts a photo from another device first", async () => {
    api.removeBg.mockImplementation(() => new Promise(() => {}));
    const { store } = await openApp();
    api.listImages.mockResolvedValue([]);
    await store.getState().load();
    store.getState().add([file("first.jpg")]);
    await vi.advanceTimersByTimeAsync(10);
    store.getState().add([file("second.jpg")]);
    await vi.advanceTimersByTimeAsync(10);
    const before = store.getState().photos.map((p) => p.name);
    expect(before).toEqual(["second.jpg", "first.jpg"]);
    const listed = [...store.getState().photos].reverse().map((p, i) => ({ ...image(p.imageId!), filename: p.name, created_at: at(i * 3), processing: true }));
    const { store: again } = await openApp();
    api.listImages.mockResolvedValue([...listed, { ...image("elsewhere"), filename: "phone.jpg", created_at: at(20) }]);
    await again.getState().load();
    expect(again.getState().photos.map((p) => p.name)).toEqual(["phone.jpg", ...before]);
  });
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
    expect(photo()).toMatchObject({ status: "removing", note: "Waiting for free memory on the computer. Closing other programs there helps." });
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
    expect(photo()).toMatchObject({ safe: false, note: "Waiting for free memory on the computer. Closing other programs there helps." });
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

describe("with the server's queue", () => {
  const queued = (ahead = 0) => ({ ...image("id1"), processing: true, waiting_reason: "queue", ahead, started_at: null, error: null });
  const running = () => ({ ...image("id1"), processing: true, waiting_reason: null, started_at: new Date().toISOString(), error: null });
  const done = () => ({ ...image("id1", 1), processing: false, error: null });

  it("queues at upload, shows the queue, and never sends the photo again", async () => {
    api.uploadFiles.mockResolvedValue({ images: [queued(2)] });
    api.listImages.mockResolvedValueOnce([queued(1)]).mockResolvedValueOnce([running()]).mockResolvedValue([done()]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(10);
    expect(api.uploadFiles).toHaveBeenCalledWith([expect.any(File)], expect.objectContaining({ removeBackground: true }));
    expect(photo()).toMatchObject({ status: "waiting", ahead: 2, safe: true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(photo()).toMatchObject({ status: "waiting", ahead: 1 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(photo()).toMatchObject({ status: "removing", ahead: undefined });
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", cutoutRevision: 1, safe: undefined });
    expect(server.queueCutout).not.toHaveBeenCalled();
    expect(api.removeBg).not.toHaveBeenCalled();
  });

  it("sends it to the queue when the upload didn't, and says when it waits for memory", async () => {
    server.queueCutout.mockResolvedValue({ ...queued(), waiting_reason: "low_memory" });
    api.listImages.mockResolvedValueOnce([{ ...queued(), waiting_reason: "low_memory" }]).mockResolvedValue([done()]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(10);
    expect(photo()).toMatchObject({ status: "waiting", waitReason: "low_memory", safe: true });
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", waitReason: undefined });
    expect(api.removeBg).not.toHaveBeenCalled();
  });

  it("sends again only when a lost request never arrived", async () => {
    server.queueCutout.mockRejectedValueOnce(offline()).mockResolvedValue(queued());
    api.listImages.mockResolvedValueOnce([{ ...image("id1"), processing: false, error: null }]).mockResolvedValue([done()]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready" });
    expect(server.queueCutout).toHaveBeenCalledTimes(2);
  });

  it("takes a waiting photo out of the queue on Stop, without an error", async () => {
    api.uploadFiles.mockResolvedValue({ images: [queued(3)] });
    server.stopCutout.mockResolvedValue({ ...image("id1"), processing: false, error: null });
    api.listImages.mockResolvedValue([queued(3)]);
    const { store, photo } = await openApp();
    const [key] = store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(10);
    store.getState().keepBackground(key);
    expect(server.stopCutout).toHaveBeenCalledWith("id1");
    api.listImages.mockResolvedValue([{ ...image("id1"), processing: false, error: null }]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "ready", stopped: true });
    expect(photo().cutoutRevision ?? photo().error).toBeUndefined();
    expect(server.queueCutout).not.toHaveBeenCalled();
  });

  it("shows the server's error with Try again", async () => {
    api.uploadFiles.mockResolvedValue({ images: [running()] });
    const error = { code: "processing_failed", message: "The background couldn't be removed.", retryable: true };
    api.listImages.mockResolvedValue([{ ...image("id1"), processing: false, error }]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ status: "failed", error: error.message });
  });

  it("never gives up while the server is away, because it keeps working", async () => {
    api.uploadFiles.mockResolvedValue({ images: [running()] });
    api.listImages.mockRejectedValue(offline());
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(photo()).toMatchObject({ status: "removing", note: "Connection lost. Checking again…" });
    api.listImages.mockResolvedValue([done()]);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(photo()).toMatchObject({ status: "ready", note: undefined });
  });

  it("asks the queue again after a reload, which is harmless", async () => {
    api.uploadFiles.mockResolvedValue({ images: [running()] });
    api.listImages.mockResolvedValue([running()]);
    const first = await openApp();
    first.store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(10);
    server.queueCutout.mockResolvedValue(running());
    api.listImages.mockResolvedValueOnce([running()]).mockResolvedValue([done()]);
    const second = await openApp();
    await second.store.getState().load();
    await vi.runAllTimersAsync();
    expect(second.photo()).toMatchObject({ status: "ready", cutoutRevision: 1 });
    expect(api.removeBg).not.toHaveBeenCalled();
  });
});

describe("delete with Undo", () => {
  async function two() {
    api.removeBg.mockImplementation(async (id: string) => image(id, 1));
    const app = await openApp();
    app.store.getState().add([file("a.jpg"), file("b.jpg")]);
    await vi.runAllTimersAsync();
    return app;
  }
  const names = (store: Awaited<ReturnType<typeof openApp>>["store"]) => store.getState().photos.map((p) => p.name).sort();

  it("joins deletes in the window, and Undo brings both back", async () => {
    const { store } = await two();
    api.deleteImage.mockImplementation(async () => Date.now() + 30_000);
    api.restoreImage.mockResolvedValue({});
    const [a, b] = store.getState().photos;
    await store.getState().remove(a.key);
    await vi.advanceTimersByTimeAsync(3000);
    await store.getState().remove(b.key);
    expect(store.getState().deleted?.photos).toHaveLength(2);
    await store.getState().undoDelete();
    expect(names(store)).toEqual(["a.jpg", "b.jpg"]);
  });

  it("never offers Undo past what the server keeps: each photo leaves a second before its time", async () => {
    const { store } = await two();
    // The live server keeps a photo 8 s; the second delete restarts the toast's 10 s
    api.deleteImage.mockImplementation(async () => Date.now() + 8000);
    const [a, b] = store.getState().photos;
    await store.getState().remove(a.key);
    await vi.advanceTimersByTimeAsync(5000);
    await store.getState().remove(b.key);
    await vi.advanceTimersByTimeAsync(2100);
    // a's 8 s less a second have passed: only b can still come back
    expect(store.getState().deleted?.photos.map((d) => d.photo.name)).toEqual(["b.jpg"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().deleted).toBeUndefined();
  });

  it("holding the toast stops its time, but not the server's", async () => {
    const { store } = await two();
    api.deleteImage.mockImplementation(async () => Date.now() + 30_000);
    await store.getState().remove(store.getState().photos[0].key);
    store.getState().holdDeleted(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(store.getState().deleted?.photos).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.getState().deleted).toBeUndefined();
  });

  it("lets go: the time runs on from where it stood, on any screen", async () => {
    const { store } = await two();
    api.deleteImage.mockImplementation(async () => Date.now() + 30_000);
    await store.getState().remove(store.getState().photos[0].key);
    await vi.advanceTimersByTimeAsync(4000);
    store.getState().holdDeleted(true);
    await vi.advanceTimersByTimeAsync(5000);
    store.getState().holdDeleted(false);
    await vi.advanceTimersByTimeAsync(5500);
    expect(store.getState().deleted).toBeDefined();
    await vi.advanceTimersByTimeAsync(600);
    expect(store.getState().deleted).toBeUndefined();
  });

  it("asks the server only after the editor's last save", async () => {
    const { store } = await two();
    const order: string[] = [];
    api.deleteImage.mockImplementation(async () => {
      order.push("delete");
      return Date.now() + 30_000;
    });
    const key = store.getState().photos[0].key;
    const saved = new Promise((r) => setTimeout(() => r(order.push("save")), 200));
    const done = store.getState().remove(key, saved);
    // Off the list at once
    expect(store.getState().photos.some((p) => p.key === key)).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    await done;
    expect(order).toEqual(["save", "delete"]);
  });

  it("says when a photo couldn't be restored", async () => {
    const { store } = await two();
    api.deleteImage.mockImplementation(async () => Date.now() + 30_000);
    api.restoreImage.mockRejectedValue(new ApiError("gone", 410));
    await store.getState().remove(store.getState().photos[0].key);
    await store.getState().undoDelete();
    expect(store.getState().problem).toBe("1 photo couldn't be restored: it's deleted for good.");
  });
});

describe("Undo before the delete has gone", () => {
  it("never deletes a photo undone while the editor's last save was still on its way", async () => {
    api.removeBg.mockImplementation(async (id: string) => image(id, 1));
    const { store } = await openApp();
    store.getState().add([file("a.jpg")]);
    await vi.runAllTimersAsync();
    api.deleteImage.mockImplementation(async () => Date.now() + 30_000);
    api.restoreImage.mockRejectedValue(new ApiError("not deleted", 409));
    const saved = new Promise((r) => setTimeout(r, 1000));
    const done = store.getState().remove(store.getState().photos[0].key, saved);
    await store.getState().undoDelete();
    await vi.advanceTimersByTimeAsync(1500);
    await done;
    expect(api.deleteImage).not.toHaveBeenCalled();
    expect(store.getState().photos.map((p) => p.name)).toEqual(["a.jpg"]);
  });

  it("restores after a DELETE that was already on its way, and skips the ones not sent yet", async () => {
    api.removeBg.mockImplementation(async (id: string) => image(id, 1));
    const { store } = await openApp();
    store.getState().add([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
    await vi.runAllTimersAsync();
    const order: string[] = [];
    api.deleteImage.mockImplementation(async (id: string) => {
      order.push(`delete ${id}`);
      await new Promise((r) => setTimeout(r, 500));
      return Date.now() + 30_000;
    });
    api.restoreImage.mockImplementation(async (id: string) => {
      order.push(`restore ${id}`);
      return {};
    });
    const done = store.getState().removeMany(store.getState().photos.map((p) => p.key));
    await vi.advanceTimersByTimeAsync(100);
    const undone = store.getState().undoDelete();
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all([done, undone]);
    // The first was on its way: deleted, then restored. The other two were never sent
    expect(order).toHaveLength(2);
    expect(order[0]).toMatch(/^delete /);
    expect(order[1]).toBe(order[0].replace("delete", "restore"));
    expect(store.getState().photos).toHaveLength(3);
  });
});

describe("uploads on a weak connection", () => {
  const settled = { ...image("up", 1), processing: false };
  beforeEach(() => {
    server.queueCutout.mockResolvedValue(settled);
    api.listImages.mockResolvedValue([]);
  });

  it("tries a failed upload again by itself, waiting longer each time", async () => {
    const times: number[] = [];
    api.uploadFiles.mockImplementation(async () => {
      times.push(Date.now());
      if (times.length < 3) throw offline();
      return { images: [image("up")] };
    });
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ imageId: "up", status: "ready" });
    expect(times).toHaveLength(3);
    expect(times[2] - times[1]).toBeGreaterThan(times[1] - times[0]);
  });

  it("says which photos couldn't be uploaded after three tries, and one tap sends them all", async () => {
    api.uploadFiles.mockRejectedValue(offline());
    const { store, module } = await openApp();
    store.getState().add([file("a.jpg"), file("b.jpg")]);
    await vi.runAllTimersAsync();
    expect(api.uploadFiles).toHaveBeenCalledTimes(6);
    expect(module.notUploaded(store.getState().photos).map((p) => p.name)).toEqual(["a.jpg", "b.jpg"]);
    let n = 0;
    api.uploadFiles.mockImplementation(async () => ({ images: [image(`up${++n}`)] }));
    store.getState().retryUploads();
    await vi.runAllTimersAsync();
    expect(store.getState().photos.map((p) => p.imageId)).toEqual(["up1", "up2"]);
    expect(module.notUploaded(store.getState().photos)).toEqual([]);
  });

  it("doesn't send a photo twice when only the answer was lost", async () => {
    api.uploadFiles.mockRejectedValue(offline());
    api.listImages.mockImplementation(async () => [{ ...settled, filename: "mug.jpg", created_at: new Date().toISOString() }]);
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(api.uploadFiles).toHaveBeenCalledTimes(1);
    expect(photo()).toMatchObject({ imageId: "up", status: "ready" });
  });

  it("looks for a photo that arrived late before a tap on Try again sends it", async () => {
    api.uploadFiles.mockRejectedValue(offline());
    const { store, photo } = await openApp();
    store.getState().add([file()]);
    const arrived = { ...settled, filename: "mug.jpg", created_at: new Date().toISOString() };
    await vi.runAllTimersAsync();
    expect(photo().status).toBe("failed");
    api.listImages.mockResolvedValue([arrived]);
    store.getState().retryUploads();
    await vi.runAllTimersAsync();
    expect(api.uploadFiles).toHaveBeenCalledTimes(3);
    expect(photo()).toMatchObject({ imageId: "up", status: "ready" });
  });

  it("sends nothing more of a photo deleted between tries, and carries on after Undo", async () => {
    api.uploadFiles.mockRejectedValueOnce(offline()).mockResolvedValue({ images: [image("up")] });
    const { store, photo } = await openApp();
    const [key] = store.getState().add([file()]);
    await vi.advanceTimersByTimeAsync(100);
    void store.getState().remove(key);
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.uploadFiles).toHaveBeenCalledTimes(1);
    await store.getState().undoDelete();
    await vi.runAllTimersAsync();
    expect(photo()).toMatchObject({ key, imageId: "up", status: "ready" });
  });

  it("doesn't try again when the server refuses the photo", async () => {
    api.uploadFiles.mockRejectedValue(new ApiError("That file is too large.", 413));
    const { store, module, photo } = await openApp();
    store.getState().add([file()]);
    await vi.runAllTimersAsync();
    expect(api.uploadFiles).toHaveBeenCalledTimes(1);
    expect(photo()).toMatchObject({ status: "failed", error: "That file is too large." });
    expect(module.notUploaded(store.getState().photos)).toEqual([]);
  });

  it("offers photos that weren't uploaded before a reload, and adds them under their own keys", async () => {
    api.uploadFiles.mockImplementation(() => new Promise(() => {}));
    const first = await openApp();
    const keys = first.store.getState().add([file("a.jpg"), file("b.jpg")]);
    await vi.advanceTimersByTimeAsync(10);
    const { store } = await openApp();
    await store.getState().load();
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().unfinished.map((p) => p.name)).toEqual(["a.jpg", "b.jpg"]);
    let n = 0;
    api.uploadFiles.mockImplementation(async () => ({ images: [image(`up${++n}`)] }));
    store.getState().addUnfinished();
    await vi.runAllTimersAsync();
    expect(store.getState().photos.map((p) => [p.key, p.imageId])).toEqual([[keys[0], "up1"], [keys[1], "up2"]]);
    expect(store.getState().unfinished).toEqual([]);
  });

  it("doesn't offer a photo again that did arrive before the reload, and keeps its key", async () => {
    api.uploadFiles.mockImplementation(() => new Promise(() => {}));
    const first = await openApp();
    const [key] = first.store.getState().add([file("a.jpg")]);
    await vi.advanceTimersByTimeAsync(10);
    api.listImages.mockResolvedValue([{ ...settled, filename: "a.jpg", created_at: new Date().toISOString() }]);
    const { store } = await openApp();
    await store.getState().load();
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().photos.map((p) => [p.key, p.imageId])).toEqual([[key, "up"]]);
    expect(store.getState().unfinished).toEqual([]);
  });
});
