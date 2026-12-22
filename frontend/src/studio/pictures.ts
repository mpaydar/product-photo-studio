import type { Size } from "../editor/geometry";
import type { Picture } from "../editor/render";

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
