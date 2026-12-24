export interface ImageEntry {
  image_id: string;
  filename: string;
  url: string;
  versions: string[];
  /** Rises every time a version is saved; the highest is the latest. */
  version_revisions?: Record<string, number>;
  /** The id the photo was uploaded with, from servers that keep it. */
  client_id?: string | null;
}

export type Step = 0 | 1 | 2 | 3 | 4;
export const STEP_LABELS = ["Upload", "Remove BG", "Touch Up", "Compose", "Export"] as const;

export interface BgSettings {
  model: string | null; // null = let the server use its default
  bgcolor: number[] | null; // [R, G, B, A] or null for transparent
}

export interface InpaintSettings {
  brushSize: number;
}

export interface ExportSettings {
  format: "png" | "jpg" | "webp";
  quality: number;
  width: number;
  height: number;
}
