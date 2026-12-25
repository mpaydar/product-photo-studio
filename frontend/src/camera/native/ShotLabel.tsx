import { shotText, useShots } from "./shots";

/** Beside a photo of the iPhone trial: "30 cm by hand · 2x". Nothing for other photos. */
export function ShotLabel({ id }: { id?: string }) {
  const shot = useShots((s) => (id ? s.shots[id] : undefined));
  return shot ? <span data-shot-label className="block text-xs text-muted tabular-nums">{shotText(shot)}</span> : null;
}
