import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";

const PATHS = {
  looks: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 16.5v4M16.5 18.5h4",
  back: "M15 5l-7 7 7 7",
  undo: "M9 7L4 12l5 5M4 12h10a5 5 0 010 10h-2",
  redo: "M15 7l5 5-5 5M20 12H10a5 5 0 000 10h2",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z",
  photos: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01",
  background: "M4 4h16v16H4zM4 12l8-8M4 20L20 4M12 20l8-8",
  erase: "M9 20l-5-5L14 5l6 6-9 9zM9 10l6 6M9 20h11",
  crop: "M7 3v14h14M3 7h14v14",
  light: "M12 16a4 4 0 100-8 4 4 0 000 8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4",
  text: "M5 7V5h14v2M12 5v14M9 19h6",
  size: "M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6",
  turn: "M20 11a8 8 0 10-2 6M20 5v6h-6",
  mirror: "M12 3v18M9 7L3 17h6zM15 7l6 10h-6z",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  close: "M6 6l12 12M18 6L6 18",
  share: "M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1",
  download: "M12 4v11M8 11l4 4 4-4M5 20h14",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  compare: "M4 5h16v14H4zM12 3v18M7 9l2 2-2 2",
  listing: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01",
  warn: "M12 4l9 16H3zM12 10v4M12 17h.01",
};
export type IconName = keyof typeof PATHS;

export const Icon = ({ name, className = "size-6" }: { name: IconName; className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={PATHS[name]} />
  </svg>
);

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const KINDS = {
  primary: "bg-accent text-accent-ink font-bold",
  // Secondary buttons sit on raised grey; the edge keeps them visible on any surface
  plain: "bg-raised border border-control text-ink font-semibold",
  quiet: "text-ink font-semibold",
};
export const buttonClass = (kind: keyof typeof KINDS) =>
  `inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-full text-base disabled:opacity-40 active:opacity-80 ${FOCUS} ${KINDS[kind]}`;

export function Button({ kind = "plain", icon, className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: keyof typeof KINDS;
  icon?: IconName;
}) {
  return (
    <button type="button" className={`${buttonClass(kind)} ${className}`} {...rest}>
      {icon && <Icon name={icon} className="size-5" />}
      {children}
    </button>
  );
}

export const IconButton = ({ icon, label, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) => (
  <button type="button" aria-label={label} title={label} className={`grid place-items-center size-11 shrink-0 rounded-full disabled:opacity-30 active:opacity-60 ${FOCUS} ${className}`} {...rest}>
    <Icon name={icon} />
  </button>
);

/**
 * One of a few choices, or an on/off button (Spotlight §3). Chosen: the accent fill with a ✓, drawn by CSS so the
 * label stays the button's text. Not chosen: told apart by its label and the raised fill; the edge is decoration.
 */
export const Chip = ({ active, className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean }) => (
  <button type="button" aria-pressed={active} className={`min-h-11.5 px-3.5 rounded-2xl border text-sm font-semibold disabled:opacity-40 ${active ? "bg-accent border-accent text-accent-ink before:content-['✓'] before:mr-1.5" : "bg-raised border-line text-ink"} ${FOCUS} ${className}`} {...rest}>
    {children}
  </button>
);

export const Swatch = ({ active, label, background, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean; label: string; background?: string }) => (
  <button type="button" aria-label={label} title={label} aria-pressed={active} className={`size-11 shrink-0 rounded-control border border-control ${active ? "ring-2 ring-accent ring-offset-2 ring-offset-panel" : ""} ${background ? "" : "checkerboard"} ${FOCUS}`} style={{ background }} {...rest} />
);

export function ColorPicker({ label, value, active, onChange, onEnd }: {
  label: string;
  value: string;
  active: boolean;
  onChange: (color: string) => void;
  onEnd: () => void;
}) {
  return (
    <label title={label} className={`relative size-11 shrink-0 rounded-control border border-control focus-within:ring-2 focus-within:ring-accent ${active ? "ring-2 ring-accent ring-offset-2 ring-offset-panel" : ""}`} style={{ background: active ? value : "conic-gradient(#e33, #ee3, #3c3, #3ce, #33e, #e3c, #e33)" }}>
      <span className="sr-only">{label}</span>
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} onBlur={onEnd} className="absolute inset-0 size-full opacity-0 cursor-pointer" />
    </label>
  );
}

export function Slider({ label, value, min, max, onChange, onEnd, format }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  onEnd?: () => void;
  format?: (value: number) => string;
}) {
  const text = format ? format(value) : String(Math.round(value * 100));
  return (
    <label className="block">
      <span className="flex justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted tabular-nums">{text}</span>
      </span>
      <input type="range" min={min} max={max} step={(max - min) / 100} value={value} aria-valuetext={text} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onEnd} onKeyUp={onEnd} className="slider block w-full" style={{ "--fill": `${((value - min) / (max - min)) * 100}%` } as CSSProperties} />
    </label>
  );
}

export const Switch = ({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) => (
  <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} className={`flex w-full items-center justify-between min-h-11 text-left font-medium rounded-control disabled:opacity-40 ${FOCUS}`}>
    {label}
    <span className={`w-12 h-7 p-0.5 rounded-full transition-colors ${checked ? "bg-accent" : "bg-muted/50"}`}>
      <span className={`block size-6 rounded-full bg-panel transition-transform ${checked ? "translate-x-5" : ""}`} />
    </span>
  </button>
);

export const Notice = ({ children, onClose }: { children: ReactNode; onClose?: () => void }) => (
  <div role="alert" className="flex items-center gap-2 pl-4 rounded-control note-card">
    <Icon name="warn" className="size-5 shrink-0 text-warn" />
    <div className="flex-1 min-w-0 py-2.5 break-words">{children}</div>
    {onClose && <IconButton icon="close" label="Close message" onClick={onClose} />}
  </div>
);

/**
 * Readiness (Spotlight §3): the track in line, the arc in accent with round caps, the % in the middle from 48 px.
 * Sizes: 26 (header), 48 (editor card), 56-64 (computer panel), 84 (finish).
 */
export function Ring({ percent, size = 26, label = true }: { percent: number; size?: number; label?: boolean }) {
  const stroke = size < 40 ? 3 : 5;
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <span role={label ? "img" : undefined} aria-label={label ? `Listing ${shown}% ready` : undefined} aria-hidden={label ? undefined : true}
      className="relative inline-grid place-items-center shrink-0" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-line" />
        {shown > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" className="stroke-accent"
          strokeDasharray={`${(length * shown) / 100} ${length}`} />}
      </svg>
      {size >= 48 && <span className="font-display font-extrabold text-ink" style={{ fontSize: size * 0.28 }}>{shown}%</span>}
    </span>
  );
}
