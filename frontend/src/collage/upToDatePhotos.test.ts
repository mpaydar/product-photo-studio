import { afterEach, expect, it, vi } from "vitest";
import { newCollage } from "./build";

afterEach(() => vi.unstubAllGlobals());

// On frontend/collage-leak 6fdf6bb: the collage itself is answered, a photo's edit isn't. What was hidden on that photo
// on another device isn't known then, so Save has to say it couldn't check
it("a photo's edit that couldn't be read: unchecked, also when the collage itself was", async () => {
  const picture = newCollage(["a", "b"].map((k) => ({ key: k, imageId: k, width: 800, height: 600, cutoutRevision: 5, editRevision: 0, covers: [], screenshot: false })));
  const kept: Record<string, string> = { "studio.collages": JSON.stringify([{ key: "k", picture, serverId: "s1", revision: 1, updatedAt: 1 }]) };
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; }, removeItem: (k: string) => delete kept[k], key: () => null, length: 0 });
  vi.stubGlobal("window", { addEventListener: () => undefined, removeEventListener: () => undefined });
  let photosAnswer = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!url.endsWith("/edit")) return new Response(JSON.stringify({ id: "s1", revision: 1, state: picture }), { status: 200 });
    if (!photosAnswer) throw new TypeError("offline");
    return new Response(JSON.stringify({ revision: 0, state: null }), { status: 200 });
  }));
  vi.resetModules();
  const { usePhotos } = await import("../studio/photos");
  const { upToDate } = await import("./upToDate");
  usePhotos.setState({ photos: ["a", "b"].map((k) => ({ key: k, imageId: k, name: k, status: "ready" })) as never });
  expect(await upToDate("k")).toBe("same");
  photosAnswer = false;
  expect(await upToDate("k")).toBe("unchecked");
});
