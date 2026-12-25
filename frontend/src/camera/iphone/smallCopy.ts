import type { CheckAnswer } from "../checks";
import { CHECK_PX, shotChecks } from "../shotChecks";

/** Enough for the picture's frame on the largest iPhone; the full photo would cost the phone 100 MB to show. */
const LONG_SIDE = 1200;

/** A small copy of a photo just taken, to show at once, and what the blur check says about it. Nothing leaves the phone. */
export async function smallCopy(photo: Blob, width: number, height: number): Promise<{ url: string; blur?: CheckAnswer } | undefined> {
  try {
    const k = Math.min(1, LONG_SIDE / Math.max(width, height));
    const small = await createImageBitmap(photo, { resizeWidth: Math.round(width * k), resizeHeight: Math.round(height * k), resizeQuality: "high" });
    const canvas = document.createElement("canvas");
    const draw = (side: number) => {
      const z = Math.min(1, side / Math.max(small.width, small.height));
      canvas.width = Math.round(small.width * z);
      canvas.height = Math.round(small.height * z);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return undefined;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
      return ctx;
    };
    // The limits hold at CHECK_PX only; one frame on its own, so only the checks' single-frame limits apply
    const frame = draw(CHECK_PX)?.getImageData(0, 0, canvas.width, canvas.height);
    const blur = frame && shotChecks().find((c) => c.id === "blur")?.run(frame);
    if (!draw(LONG_SIDE)) return undefined;
    small.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    canvas.width = canvas.height = 0; // iOS keeps a canvas's memory otherwise
    return blob ? { url: URL.createObjectURL(blob), blur } : undefined;
  } catch {
    return undefined; // short of memory: the preview says it in words
  }
}
