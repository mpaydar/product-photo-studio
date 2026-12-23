/**
 * "Retake on paper" (B3, §2.7): a muted line in the walk when an earlier shot's edge check finds its outline blends
 * into the surface. It uses the server's edge check (backend/services/edge_check.py) and its own numbers: the
 * check's trigger, and a stretch's luminance below 0.25 (dark) or above 0.8 (very light).
 */
export interface EdgeCheck {
  check?: boolean;
  stretches?: { luminance?: number }[];
}
export type Blend = "dark" | "light";

const DARK = 0.25;
const LIGHT = 0.8;

/** What blends on this photo, or null when nothing qualifies (a photo with both dark and very light stretches gets none). */
export function blendOf(edges: EdgeCheck | null | undefined): Blend | null {
  if (!edges?.check) return null;
  const lum = (edges.stretches ?? []).map((s) => s.luminance).filter((l): l is number => typeof l === "number");
  if (lum.some((l) => l < DARK)) return lum.some((l) => l > LIGHT) ? null : "dark";
  return lum.some((l) => l > LIGHT) ? "light" : null;
}

export const RETAKE_LIMIT = 2;

/** Whether the line may show for a shot: not on screens, at most once a shot and twice a walk. */
export function mayOffer(opts: { blend: Blend | null; screenOn?: boolean; offered: string[]; shotId: string }): boolean {
  if (!opts.blend || opts.screenOn) return false;
  return !opts.offered.includes(opts.shotId) && opts.offered.length < RETAKE_LIMIT;
}

export const retakeText = (title: string, blend: Blend) =>
  blend === "dark"
    ? { lead: `${title}: dark edges blend into the surface.`, link: "Retake on paper", tail: " for a cleaner edge." }
    : { lead: `${title}: light edges blend into the surface.`, link: "Retake on a dark cloth", tail: " for a cleaner edge." };
