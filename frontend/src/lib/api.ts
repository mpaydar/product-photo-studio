import type { ImageEntry } from "./types";

const BASE = "";

export async function uploadFiles(files: FileList | File[]): Promise<ImageEntry[]> {
  const form = new FormData();
  for (const f of files) form.append("files", f);
  const res = await fetch(`${BASE}/api/upload`, { method: "POST", body: form });
  const data = await res.json();
  return data.images;
}

export async function listImages(): Promise<ImageEntry[]> {
  const res = await fetch(`${BASE}/api/images`);
  const data = await res.json();
  return data.images;
}

export function getImageUrl(imageId: string, version?: string): string {
  const params = version ? `?version=${version}` : "";
  return `${BASE}/api/images/${imageId}${params}`;
}

export async function deleteImage(imageId: string): Promise<void> {
  await fetch(`${BASE}/api/images/${imageId}`, { method: "DELETE" });
}

export async function removeBg(imageId: string, model: string, bgcolor: number[] | null) {
  const res = await fetch(`${BASE}/api/remove-bg`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_id: imageId, model, bgcolor }),
  });
  return res.json();
}

export async function removeBgBatch(imageIds: string[], model: string, bgcolor: number[] | null) {
  const res = await fetch(`${BASE}/api/remove-bg/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_ids: imageIds, model, bgcolor }),
  });
  return res.json();
}

export async function inpaint(imageId: string, maskBase64: string, version?: string, mode: string = "auto") {
  const res = await fetch(`${BASE}/api/inpaint`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_id: imageId, mask: maskBase64, version, mode }),
  });
  return res.json();
}

export async function cropImage(
  imageId: string,
  x: number, y: number, width: number, height: number,
  outputWidth?: number, outputHeight?: number,
  version?: string,
) {
  const res = await fetch(`${BASE}/api/crop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image_id: imageId, version, x, y, width, height,
      output_width: outputWidth, output_height: outputHeight,
    }),
  });
  return res.json();
}

export async function exportImage(imageId: string, format: string, quality: number, version?: string) {
  const res = await fetch(`${BASE}/api/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_id: imageId, format, quality, version }),
  });
  return res.blob();
}

export async function exportBatch(imageIds: string[], format: string, quality: number, version?: string) {
  const res = await fetch(`${BASE}/api/export/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_ids: imageIds, format, quality, version }),
  });
  return res.blob();
}

export async function fetchBgModels(): Promise<{ models: string[]; default: string }> {
  const res = await fetch(`${BASE}/api/models/bg`);
  return res.json();
}

export async function composeImages(
  layers: { image_id: string; version?: string; x: number; y: number; width: number; height: number }[],
  canvasWidth: number,
  canvasHeight: number,
  bgcolor?: number[],
  targetImageId?: string,
) {
  const res = await fetch(`${BASE}/api/compose`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      layers,
      canvas_width: canvasWidth,
      canvas_height: canvasHeight,
      bgcolor: bgcolor ?? [255, 255, 255],
      target_image_id: targetImageId,
    }),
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
  const res = await fetch(`${BASE}/api/enhance`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image_id: imageId,
      platform,
      output_size: outputSize,
      padding_pct: paddingPct,
      bgcolor,
      shadow,
      version,
    }),
  });
  return res.json();
}
