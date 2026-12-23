import type { ReactNode } from "react";
import type { Angle } from "./shots";

/** The angle drawings on the shot card: 56 px line art, accent strokes on s2. Decorative; the words say it. */
const PATHS: Record<Angle, ReactNode> = {
  // Face-on: the front, a little screen
  front: <><rect x="12" y="12" width="32" height="24" rx="2" /><path d="M8 44h40M22 36v8M34 36v8" /></>,
  // The back: a plain panel with a logo dot and corner screws
  back: <><rect x="12" y="10" width="32" height="36" rx="3" /><circle cx="28" cy="28" r="3" /><path d="M16 14h.01M40 14h.01M16 42h.01M40 42h.01" /></>,
  // From the side: a thin edge with its ports
  side: <><rect x="8" y="22" width="40" height="12" rx="2" /><path d="M14 28h4M22 28h3M29 28h2" /></>,
  // From above: the top face, seen straight down
  top: <><rect x="10" y="14" width="36" height="28" rx="3" /><path d="M16 20h24M16 26h24M16 32h14" /></>,
  // Underneath: turned over, the label showing
  under: <><rect x="10" y="12" width="36" height="32" rx="3" /><rect x="18" y="22" width="20" height="12" rx="1" /><path d="M22 26h12M22 30h8" /></>,
  // Close up: a magnifier over a mark
  closeup: <><circle cx="24" cy="24" r="12" /><path d="M33 33l11 11M19 22l4 4 6-7" /></>,
  // The screen: a lit display with lines of text
  screen: <><rect x="10" y="10" width="36" height="28" rx="2" /><path d="M16 18h18M16 24h24M16 30h12M24 46h8M28 38v8" /></>,
  // Together: the item with what comes with it
  together: <><rect x="8" y="18" width="24" height="18" rx="2" /><circle cx="42" cy="22" r="5" /><path d="M36 38c4 0 8 2 10 6M32 27h5" /></>,
};

export function AngleDrawing({ angle, className = "" }: { angle?: Angle; className?: string }) {
  // A missing angle means no drawing, never a wrong one
  if (!angle || !PATHS[angle]) return null;
  return (
    <svg aria-hidden="true" viewBox="0 0 56 56" width="56" height="56" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 rounded-control bg-panel-2 text-accent ${className}`}>
      {PATHS[angle]}
    </svg>
  );
}

export const hasDrawing = (angle?: string): boolean => Boolean(angle && angle in PATHS);
