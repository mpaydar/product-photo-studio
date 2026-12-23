import type { Size } from "../editor/geometry";
import type { Picture } from "../editor/render";
import { isGateway, onBack, unreachable, useConnection } from "../lib/connection";
import { ApiError, request } from "../lib/http";

/** Enough for any screen. Full-size photos could use up a phone's memory, so only saving loads them. */
export const PREVIEW_SIDE = 1600;

/**
 * Loads a picture. With `maxSide` it keeps only a smaller copy, but still reports the full size.
 * Give `full` when the source is itself a preview of something larger.
 */
export async function loadPicture(source: string | Blob, maxSide = Infinity, full?: Size): Promise<Picture> {
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new Error("This picture can't be opened.");
  } finally {
    if (url !== source) URL.revokeObjectURL(url);
  }
  const { naturalWidth: width, naturalHeight: height } = image;
  const scale = maxSide / Math.max(width, height);
  if (scale >= 1) return { image, ...(full ?? { width, height }) };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This picture is too large for this device.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { image: canvas, ...(full ?? { width, height }) };
}

/**
 * loadPicture for a screen that can't do without it: when the connection is gone it waits, and asks again each time
 * it's back, also when the first request only hangs. `failed` is for pictures that really can't be opened. Returns
 * how to stop.
 */
export function openPicture(
  source: string | Blob, maxSide: number, full: Size | undefined,
  on: { opened: (picture: Picture) => void; failed: (err: Error) => void; waiting: () => void },
): () => void {
  let over = false;
  let pending = 0;
  const leave: (() => void)[] = [];
  const stop = () => {
    over = true;
    for (const each of leave) each();
  };
  const attempt = async (load: () => Promise<Picture>, missed: (err: Error) => void) => {
    pending += 1;
    try {
      const picture = await load();
      if (over) return;
      stop();
      on.opened(picture);
    } catch (err) {
      pending -= 1;
      // Another request may still bring it
      if (!over && pending === 0) missed(err as Error);
    }
  };
  const fail = (err: Error) => {
    stop();
    on.failed(err);
  };
  // Not as an image: that would join a hanging request for the same address, and wouldn't say why it failed
  const again = () => void attempt(
    async () => {
      const response = await request(source as string, { cache: "no-store" });
      const file = await response.blob().catch(() => {
        unreachable();
        throw new ApiError("The connection was lost.", 0);
      });
      return loadPicture(file, maxSide, full);
    },
    (err) => (err instanceof ApiError && (err.status === 0 || isGateway(err.status)) ? on.waiting() : fail(err)),
  );
  if (typeof source === "string") {
    leave.push(onBack(again), useConnection.subscribe(({ down }) => down && on.waiting()));
  }
  void attempt(() => loadPicture(source, maxSide, full), typeof source === "string" ? again : fail);
  return stop;
}
