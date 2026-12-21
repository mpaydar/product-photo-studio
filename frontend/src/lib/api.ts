import { ApiError, postJson, request } from "./http";
import type { ImageEntry } from "./types";

const BASE = "";

export async function uploadFiles(files: FileList | File[]): Promise<ImageEntry[]> {
  const form = new FormData();
  for (const f of files) form.append("files", f);
  const res = await request(`${BASE}/api/upload`, { method: "POST", body: form });
  const data = await res.json();
  return data.images;
}

export async function listImages(): Promise<ImageEntry[]> {
  const res = await request(`${BASE}/api/images`);
  const data = await res.json();
  return data.images;
}

/** URL for an image, or one of its edited versions. The revision makes the browser reload a version that was saved again. */
export function getImageUrl(img: Pick<ImageEntry, "image_id" | "revision">, version?: string): string {
  const url = `${BASE}/api/images/${img.image_id}`;
  if (!version) return url;
  const params = new URLSearchParams({ version });
  if (img.revision) params.set("_t", String(img.revision));
  return `${url}?${params}`;
}

export async function deleteImage(imageId: string): Promise<void> {
  try {
    await request(`${BASE}/api/images/${imageId}`, { method: "DELETE" });
  } catch (err) {
    // Already gone from the server, which is what was asked for
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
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
  outputWidth?: number, outputHeight?: number,
  version?: string,
) {
  const res = await postJson(`${BASE}/api/crop`, {
    image_id: imageId, version, x, y, width, height,
    output_width: outputWidth, output_height: outputHeight,
  });
  return res.json();
}

export async function exportImage(imageId: string, format: string, quality: number, version?: string) {
  const res = await postJson(`${BASE}/api/export`, { image_id: imageId, format, quality, version });
  return res.blob();
}

export async function exportBatch(imageIds: string[], format: string, quality: number, version?: string) {
  const res = await postJson(`${BASE}/api/export/batch`, { image_ids: imageIds, format, quality, version });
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
