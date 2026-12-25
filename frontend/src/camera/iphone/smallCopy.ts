import type { CheckAnswer } from "../checks";
import { CHECK_PX, shotChecks } from "../shotChecks";

/** Enough for the picture's frame on the largest iPhone; the full photo would cost the phone 100 MB to show. */
const LONG_SIDE = 1200;

/** Runs one job after another, in order; one that fails doesn't stop the next. */
export function oneAtATime() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const mine = last.then(job);
    last = mine.catch(() => undefined);
    return mine;
  };
}
const inTurn = oneAtATime();

interface SmallCopy { url: string; blur?: CheckAnswer }

/**
 * A small copy of a photo just taken, to show at once, and what the blur check says about it. Nothing leaves the phone.
 * One at a time: opening a 48-megapixel photo takes a lot of memory for a moment. `wanted` is asked when its turn comes.
 */
export const smallCopy = (photo: Blob, width: number, height: number, wanted: () => boolean): Promise<SmallCopy | undefined> =>
  inTurn(async () => (wanted() ? make(photo, width, height) : undefined));

async function make(photo: Blob, width: number, height: number): Promise<SmallCopy | undefined> {
  let small: ImageBitmap | undefined;
  const canvas = document.createElement("canvas");
  try {
    const k = Math.min(1, LONG_SIDE / Math.max(width, height));
    const copy = small = await createImageBitmap(photo, { resizeWidth: Math.round(width * k), resizeHeight: Math.round(height * k), resizeQuality: "high" });
    const draw = (side: number) => {
      const z = Math.min(1, side / Math.max(copy.width, copy.height));
      canvas.width = Math.round(copy.width * z);
      canvas.height = Math.round(copy.height * z);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return undefined;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(copy, 0, 0, canvas.width, canvas.height);
      return ctx;
    };
    // The limits hold at CHECK_PX only; one frame on its own, so only the checks' single-frame limits apply
    const frame = draw(CHECK_PX)?.getImageData(0, 0, canvas.width, canvas.height);
    const blur = frame && shotChecks().find((c) => c.id === "blur")?.run(frame);
    if (!draw(LONG_SIDE)) return undefined;
    copy.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    return blob ? { url: URL.createObjectURL(blob), blur } : undefined;
  } catch {
    return undefined; // short of memory: the preview says it in words
  } finally {
    small?.close();
    canvas.width = canvas.height = 0; // iOS keeps a canvas's memory otherwise
  }
}
