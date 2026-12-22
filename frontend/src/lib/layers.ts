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

export interface Size {
  w: number;
  h: number;
}

interface NewLayer {
  imageId: string;
  filename: string;
  version?: string;
  canvas: Size;
  /** The image's own size, so the layer keeps its proportions. */
  image: Size;
  /** Fraction of the canvas the layer's longest side should take up. */
  fraction: number;
  /** Number of layers already on the canvas; each one shifts the new layer so they don't overlap exactly. */
  index: number;
}

export function createLayer({ imageId, filename, version, canvas, image, fraction, index }: NewLayer): Layer {
  const scale = Math.min((canvas.w * fraction) / image.w, (canvas.h * fraction) / image.h);
  const width = Math.max(1, Math.round(image.w * scale));
  const height = Math.max(1, Math.round(image.h * scale));
  const offset = index * 60;
  return {
    id: Math.random().toString(36).slice(2, 10),
    imageId,
    version,
    x: Math.round((canvas.w - width) / 2) + offset,
    y: Math.round((canvas.h - height) / 2) + offset,
    width,
    height,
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

/** Sets one side of a layer and adjusts the other to keep its proportions. */
export function resizeLayer(l: Layer, side: "width" | "height", value: number): Layer {
  const size = Math.max(1, Math.round(value));
  return side === "width"
    ? { ...l, width: size, height: Math.max(1, Math.round((size * l.height) / l.width)) }
    : { ...l, height: size, width: Math.max(1, Math.round((size * l.width) / l.height)) };
}

/** Reads an image's displayed size (after EXIF rotation). */
export function loadImageSize(src: string): Promise<Size> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => reject(new Error("Couldn't load that image."));
    img.src = src;
  });
}
