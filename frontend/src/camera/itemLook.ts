import type { CameraControls } from "./capabilities";
import type { CameraSource, CaptureMeta } from "./source";

/**
 * One item's photos keep one look (photo coach, supervisor's ruling): the exposure and white balance of its first
 * photo are kept and set again each time the camera opens for that item, so the colours match across its shots
 * and the cutouts sit together. Live where the camera can (Android, the iPhone app); where it can't, the photo-side
 * values do it (camera 6c, to come). The seller can let go of it; then the item isn't locked again.
 */
export interface Look {
  iso?: number;
  durationMs?: number;
  kelvin?: number;
}

const looks = new Map<string, Look>();
const released = new Set<string>();

export const lookFor = (item: string): Look | undefined => looks.get(item);

/** After a photo of the item: its look is kept, if it's the first and the seller hasn't let go. */
export function keepLook(item: string, meta: CaptureMeta): Look | undefined {
  if (looks.has(item) || released.has(item)) return looks.get(item);
  const look: Look = { iso: meta.iso, durationMs: meta.exposureTime, kelvin: meta.kelvin };
  if (look.iso === undefined && look.durationMs === undefined && look.kelvin === undefined) return undefined;
  looks.set(item, look);
  return look;
}

/** The seller let go: the camera finds exposure and white balance itself again, for the rest of this item. */
export function releaseLook(item: string) {
  looks.delete(item);
  released.add(item);
}

/** Sets the look on the camera, as far as it can; true when anything was set. */
export async function applyLook(source: CameraSource, c: CameraControls, look: Look): Promise<boolean> {
  let any = false;
  if (look.iso !== undefined && look.durationMs !== undefined && c.exposure.lock && c.exposure.time && c.exposure.iso) {
    any = (await source.setManualExposure({ iso: look.iso, durationMs: look.durationMs })) || any;
  }
  if (look.kelvin !== undefined && c.whiteBalance.temperature) any = (await source.setWhiteBalance({ kelvin: look.kelvin })) || any;
  return any;
}

/** Back to the camera's own exposure and white balance. */
export async function freeLook(source: CameraSource) {
  await source.setManualExposure("auto");
  await source.setWhiteBalance("auto");
}

/** For tests: forget every item. */
export function resetLooks() {
  looks.clear();
  released.clear();
}
