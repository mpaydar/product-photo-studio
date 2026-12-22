/** Crop area as fractions (0..1) of the image. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Reshapes a crop to an aspect ratio in real pixels, keeping its center and staying inside the image. */
export function fitCropToRatio(crop: CropRect, ratio: number | null, image: { w: number; h: number }): CropRect {
  if (ratio === null) return crop;
  let w = crop.w;
  let h = (w * image.w) / image.h / ratio;
  const max = Math.max(crop.h, 0.8);
  if (h > max) {
    w *= max / h;
    h = max;
  }
  const clamp = (start: number, size: number) => Math.max(0, Math.min(1 - size, start));
  return { x: clamp(crop.x + (crop.w - w) / 2, w), y: clamp(crop.y + (crop.h - h) / 2, h), w, h };
}
