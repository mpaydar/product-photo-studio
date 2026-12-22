import type { Bar } from "./progress";

/** A slim bar under a progress line: real bytes, steady motion while working, full when done. Never a guess. */
export function ProgressBar({ bar, className = "" }: { bar: Bar; className?: string }) {
  if (bar.kind === "none" || bar.kind === "dots") return null;
  return (
    <span aria-hidden className={`block h-1 rounded-full bg-ink/10 overflow-hidden ${className}`}>
      {bar.kind === "moving" ? (
        // The full-width wrapper sweeps, so the third-wide bar crosses the whole track; still, it shows as a faint full bar
        <span className="block h-full animate-sweep motion-reduce:animate-none">
          <span className="block h-full w-1/3 rounded-full bg-accent motion-reduce:w-full motion-reduce:opacity-40" />
        </span>
      ) : (
        <span className="block h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${(bar.kind === "full" ? 1 : bar.fraction) * 100}%` }} />
      )}
    </span>
  );
}

/** One segment per photo, in place, so a failure shows where it is. */
export function Segments({ segments }: { segments: ("ready" | "failed" | "working")[] }) {
  return (
    <span aria-hidden className="flex gap-0.5 h-1.5">
      {segments.map((s, i) => (
        <span key={i} className={`flex-1 min-w-0.5 rounded-full ${s === "ready" ? "bg-accent" : s === "failed" ? "bg-warn" : "bg-ink/15"}`} />
      ))}
    </span>
  );
}
