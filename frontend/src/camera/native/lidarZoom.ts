import type { CameraSource } from "../source";

/**
 * Zoom, for the distance strip. A phone may not measure at 2x: its camera then switches LiDAR off by itself, and here
 * it comes back on at 1x. `lost` says that this is why it's off; a LiDAR the seller switched off stays off.
 */
export async function zoomKeepingLidar(source: CameraSource, zoom: number, wasOn: boolean, lost: { current: boolean }) {
  await source.setZoom(zoom);
  const d = await source.distance?.();
  if (!d || d.on) return void (lost.current = false);
  if (wasOn) lost.current = true;
  // Refused (a photo is being taken): still lost, so the next press on 1x tries again
  if (lost.current && zoom === 1 && d.available && (await source.measureDistance?.(true))) lost.current = false;
}
