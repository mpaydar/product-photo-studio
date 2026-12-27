import { appendBox, type Box } from "../camera/box";
import { appendDepth } from "../camera/depth";
import { ApiError, postFormWithProgress, postJson, request } from "./http";
import type { ImageEntry } from "./types";

const BASE = "";

const MAX_FILE_BYTES = 25 * 1024 * 1024;

function uploadProblem(file: File): string | undefined {
  if (/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    // iPhones can send a converted photo that keeps its old name, so a JPEG type wins
    if (file.type !== "image/jpeg") return "HEIC photo. Export it as JPG, then add it again.";
  } else if (file.type && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    return "Not a JPG, PNG or WebP photo.";
  }
  return file.size > MAX_FILE_BYTES ? "Larger than 25 MB." : undefined;
}

export interface UploadResult {
  images: ImageEntry[];
  /** Says which files couldn't be added, and why. */
  problem?: string;
}

/** Uploads what it can. Unusable files don't stop the others. */
export async function uploadFiles(
  files: File[],
  options: { removeBackground?: boolean; clientId?: string; itemId?: string; box?: Box; onProgress?: (sent: number, total: number) => void } = {},
): Promise<UploadResult> {
  const refused: { filename: string; message: string }[] = [];
  const form = new FormData();
  for (const file of files) {
    const message = uploadProblem(file);
    if (message) refused.push({ filename: file.name, message });
    else form.append("files", file);
  }
  // Queued on the server in the same request, so a phone that locks right after uploading loses nothing
  if (options.removeBackground) form.append("remove_bg", "true");
  // One file's own id: sent again, the server answers with the photo it already has
  if (options.clientId) form.append("client_id", options.clientId);
  // Joins that item (photos taken back to back, or the one the seller chose)
  if (options.itemId) form.append("item_id", options.itemId);
  appendBox(form, options.box);
  if (files.length === 1) appendDepth(form, files[0]);
  let images: ImageEntry[] = [];
  if (refused.length < files.length) {
    // With onProgress the real bytes sent are reported, for the seller's progress line
    const data = (options.onProgress
      ? await postFormWithProgress(`${BASE}/api/upload`, form, options.onProgress)
      : await (await request(`${BASE}/api/upload`, { method: "POST", body: form })).json()) as { images: ImageEntry[]; errors?: { filename: string; message: string }[] };
    images = data.images;
    refused.push(...(data.errors ?? []));
  }
  if (refused.length === 0) return { images };
  const shown = refused.slice(0, 3).map((r) => `${r.filename}: ${r.message}`);
  if (refused.length > 3) shown.push(`And ${refused.length - 3} more.`);
  return { images, problem: `Couldn't add ${refused.length} of ${files.length} files. ${shown.join(" ")}` };
}

export async function listImages(): Promise<ImageEntry[]> {
  const res = await request(`${BASE}/api/images`);
  const data = await res.json();
  return data.images;
}

/** URL for an image, or one of its edited versions. The revision makes the browser reload a version that was saved again. */
export function getImageUrl(img: Pick<ImageEntry, "image_id" | "version_revisions">, version?: string): string {
  const url = `${BASE}/api/images/${img.image_id}`;
  if (!version) return url;
  const params = new URLSearchParams({ version });
  const revision = img.version_revisions?.[version];
  if (revision) params.set("rev", String(revision));
  return `${url}?${params}`;
}

/** Deletes at once; the server keeps the photo until the returned time (ms) so Undo can bring it back. */
export async function deleteImage(imageId: string, collagesKeep = true): Promise<number | undefined> {
  try {
    // A collage using the photo keeps its own copy of it; without that the server refuses while one uses it
    const res = await request(`${BASE}/api/images/${imageId}${collagesKeep ? "?collages=keep" : ""}`, { method: "DELETE" });
    const answer = (await res.json().catch(() => ({}))) as { undo_until?: string };
    const until = answer.undo_until ? Date.parse(answer.undo_until) : NaN;
    return Number.isFinite(until) ? until : undefined;
  } catch (err) {
    // Already gone from the server, which is what was asked for
    if (!(err instanceof ApiError && err.status === 404)) throw err;
    return undefined;
  }
}

/** Brings back a photo deleted moments ago. 410 "undo_expired" when it's too late. */
export async function restoreImage(imageId: string): Promise<void> {
  await request(`${BASE}/api/images/${imageId}/restore`, { method: "POST" });
}

export async function removeBg(imageId: string, model: string | null, bgcolor: number[] | null) {
  const res = await postJson(`${BASE}/api/remove-bg`, { image_id: imageId, model: model ?? undefined, bgcolor });
  return res.json();
}

export async function removeBgBatch(imageIds: string[], model: string | null, bgcolor: number[] | null) {
  const res = await postJson(`${BASE}/api/remove-bg/batch`, { image_ids: imageIds, model: model ?? undefined, bgcolor });
  return res.json();
}

export async function inpaint(imageId: string, maskBase64: string, version?: string, mode: string = "auto") {
  const res = await postJson(`${BASE}/api/inpaint`, { image_id: imageId, mask: maskBase64, version, mode });
  return res.json();
}

export async function cropImage(
  imageId: string,
  x: number, y: number, width: number, height: number,
  version?: string,
) {
  const res = await postJson(`${BASE}/api/crop`, {
    image_id: imageId, version, x, y, width, height,
  });
  return res.json();
}

/** Exact output size. The server fits the image inside and pads it; null keeps the original size. */
export type OutputSize = { width: number; height: number } | null;

const sizeParams = (size: OutputSize) => ({ output_width: size?.width, output_height: size?.height });

export async function exportImage(imageId: string, format: string, quality: number, size: OutputSize, version?: string) {
  const res = await postJson(`${BASE}/api/export`, {
    image_id: imageId, format, quality, version, ...sizeParams(size),
  });
  return res.blob();
}

export async function exportBatch(imageIds: string[], format: string, quality: number, size: OutputSize) {
  const res = await postJson(`${BASE}/api/export/batch`, {
    image_ids: imageIds, format, quality, ...sizeParams(size),
  });
  return res.blob();
}

export async function fetchBgModels(): Promise<{ models: string[]; default: string }> {
  const res = await request(`${BASE}/api/models/bg`);
  return res.json();
}

export async function composeImages(
  layers: { image_id: string; version?: string; x: number; y: number; width: number; height: number }[],
  canvasWidth: number,
  canvasHeight: number,
  bgcolor?: number[],
  targetImageId?: string,
) {
  const res = await postJson(`${BASE}/api/compose`, {
    layers,
    canvas_width: canvasWidth,
    canvas_height: canvasHeight,
    bgcolor: bgcolor ?? [255, 255, 255],
    target_image_id: targetImageId,
  });
  return res.json();
}

export async function enhanceForMarketplace(
  imageId: string,
  platform?: string,
  outputSize?: number,
  paddingPct?: number,
  bgcolor?: number[],
  shadow?: boolean,
  version?: string,
) {
  const res = await postJson(`${BASE}/api/enhance`, {
    image_id: imageId,
    platform,
    output_size: outputSize,
    padding_pct: paddingPct,
    bgcolor,
    shadow,
    version,
  });
  return res.json();
}
