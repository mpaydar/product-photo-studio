export interface Layer {
  id: string;
  imageId: string;
  version?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  filename: string;
  zDepth: number; // 3D z-axis depth: 0 = neutral, positive = toward user, negative = away
}

export interface ApiLayer {
  image_id: string;
  version?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface NewLayer {
  imageId: string;
  filename: string;
  version?: string;
  canvas: { w: number; h: number };
  /** Fraction of the canvas width the layer should take up. */
  fraction: number;
  /** Number of layers already on the canvas; each one shifts the new layer so they don't overlap exactly. */
  index: number;
}

export function createLayer({ imageId, filename, version, canvas, fraction, index }: NewLayer): Layer {
  const size = Math.round(canvas.w * fraction);
  const offset = index * 60;
  return {
    id: Math.random().toString(36).slice(2, 10),
    imageId,
    version,
    x: Math.round((canvas.w - size) / 2) + offset,
    y: Math.round((canvas.h - size) / 2) + offset,
    width: size,
    height: size,
    filename,
    zDepth: 0,
  };
}

/** Applies zDepth as a scale factor around the layer's center (+100 = 1.2x, -100 = 0.8x). */
export function toApiLayer(l: Layer): ApiLayer {
  const depthScale = 1 + l.zDepth / 500;
  const width = Math.round(l.width * depthScale);
  const height = Math.round(l.height * depthScale);
  return {
    image_id: l.imageId,
    version: l.version,
    x: Math.round(l.x + l.width / 2 - width / 2),
    y: Math.round(l.y + l.height / 2 - height / 2),
    width,
    height,
  };
}
