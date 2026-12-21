import { create } from "zustand";
import type { ImageEntry, Step, BgSettings, InpaintSettings, ExportSettings } from "../lib/types";

interface AppState {
  images: ImageEntry[];
  activeImageId: string | null;
  currentStep: Step;
  bgSettings: BgSettings;
  inpaintSettings: InpaintSettings;
  exportSettings: ExportSettings;
  processing: boolean;

  setImages: (images: ImageEntry[]) => void;
  addImages: (images: ImageEntry[]) => void;
  removeImage: (id: string) => void;
  updateImageVersions: (id: string, versions: string[]) => void;
  setActiveImage: (id: string | null) => void;
  setStep: (step: Step) => void;
  setBgSettings: (s: Partial<BgSettings>) => void;
  setInpaintSettings: (s: Partial<InpaintSettings>) => void;
  setExportSettings: (s: Partial<ExportSettings>) => void;
  setProcessing: (p: boolean) => void;
}

export const useAppStore = create<AppState>((set) => ({
  images: [],
  activeImageId: null,
  currentStep: 0,
  bgSettings: { model: "birefnet-general", bgcolor: null },
  inpaintSettings: { brushSize: 30 },
  exportSettings: { format: "png", quality: 95, width: 1600, height: 1600 },
  processing: false,

  setImages: (images) => set({ images }),
  addImages: (newImages) =>
    set((s) => ({
      images: [...s.images, ...newImages],
      activeImageId: s.activeImageId ?? newImages[0]?.image_id ?? null,
    })),
  removeImage: (id) =>
    set((s) => ({
      images: s.images.filter((i) => i.image_id !== id),
      activeImageId: s.activeImageId === id ? null : s.activeImageId,
    })),
  updateImageVersions: (id, versions) =>
    set((s) => ({
      images: s.images.map((i) =>
        i.image_id === id
          ? { ...i, versions, revision: Math.max(Date.now(), (i.revision ?? 0) + 1) }
          : i
      ),
    })),
  setActiveImage: (id) => set({ activeImageId: id }),
  setStep: (step) => set({ currentStep: step }),
  setBgSettings: (s) =>
    set((prev) => ({ bgSettings: { ...prev.bgSettings, ...s } })),
  setInpaintSettings: (s) =>
    set((prev) => ({ inpaintSettings: { ...prev.inpaintSettings, ...s } })),
  setExportSettings: (s) =>
    set((prev) => ({ exportSettings: { ...prev.exportSettings, ...s } })),
  setProcessing: (p) => set({ processing: p }),
}));
