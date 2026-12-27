import type { StudioPhoto } from "../../studio/photos";
import { depthSays } from "./depth";
import { shotText, useShots } from "./shots";

/** Beside a photo of the iPhone trial: "30 cm by hand · 2x", and which way made its cutout. Nothing for other photos. */
export function ShotLabel({ photo }: { photo: StudioPhoto }) {
  const id = photo.imageId, shot = useShots((s) => (id ? s.shots[id] : undefined));
  if (!shot) return null;
  const depth = depthSays(photo);
  return (
    <>
      <span data-shot-label className="block text-xs text-muted tabular-nums">{shotText(shot)}</span>
      {depth && <span data-depth-label className="block text-xs text-muted">{depth}</span>}
    </>
  );
}
