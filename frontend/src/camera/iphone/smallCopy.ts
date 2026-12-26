import type { Box } from "../box";
import type { CheckAnswer, Frame } from "../checks";
import { CHECK_PX, look, shotChecks, type Look } from "../shotChecks";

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

/** Short of memory, opening a photo may never answer: after this long it counts as not read, and the next has its turn. */
export const COPY_MS = 8000;

/** `read`: the numbers behind `blur`, for the trial's record. */
interface SmallCopy { url: string; blur?: CheckAnswer; read?: Look; /** At the checks' size. */ frame?: Frame }

/**
 * A small copy of a photo just taken, to show at once, and what the blur check says about it. Nothing leaves the phone.
 * One at a time: opening a 48-megapixel photo takes a lot of memory for a moment. `wanted` is asked when its turn comes. `box`: where the item is.
 * Undefined when it couldn't be made in time; what still comes after that is let go of, and changes nothing.
 */
export const smallCopy = (photo: Blob, width: number, height: number, wanted: () => boolean, box?: Box): Promise<SmallCopy | undefined> =>
  inTurn(async () => {
    if (!wanted()) return undefined;
    let late = false, timer: ReturnType<typeof setTimeout>;
    const limit = new Promise<undefined>((done) => { timer = setTimeout(() => { late = true; done(undefined); }, COPY_MS); });
    return Promise.race([make(photo, width, height, () => late, box), limit]).finally(() => clearTimeout(timer));
  });

async function make(photo: Blob, width: number, height: number, late: () => boolean, box?: Box): Promise<SmallCopy | undefined> {
  let small: ImageBitmap | undefined;
  const canvas = document.createElement("canvas");
  try {
    const k = Math.min(1, LONG_SIDE / Math.max(width, height));
    const copy = small = await createImageBitmap(photo, { resizeWidth: Math.round(width * k), resizeHeight: Math.round(height * k), resizeQuality: "high" });
    if (late()) return undefined;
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
    const blur = frame && shotChecks(undefined, () => box).find((c) => c.id === "blur")?.run(frame);
    const read = frame && look(frame, box);
    if (!draw(LONG_SIDE)) return undefined;
    copy.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    return blob && !late() ? { url: URL.createObjectURL(blob), blur, read, frame } : undefined;
  } catch {
    return undefined; // short of memory: the preview says it in words
  } finally {
    small?.close();
    canvas.width = canvas.height = 0; // iOS keeps a canvas's memory otherwise
  }
}
