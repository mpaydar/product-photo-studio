import type { AppTip, Label, Mark } from "./appTip";

const TONE = { ready: "text-accent", fix: "text-warn", hint: "text-ink" } as const;

/** The one tip, large enough to read at arm's length: two lines at most. `over`: on the picture (sideways). `unseen`: only read out. */
export function BigTip({ tip, over = false, unseen = false }: { tip?: AppTip; over?: boolean; unseen?: boolean }) {
  return (
    <p role="status" aria-live="polite" data-camera-tip className={`${tip?.more ? "" : "line-clamp-2"} ${unseen ? "opacity-0" : ""} text-balance text-center text-[20px] leading-6 font-semibold ${tip ? TONE[tip.tone] : ""} ${over && tip ? "rounded-3xl bg-toast/85 px-4 py-2" : ""}`}>
      {tip?.text}
      {tip?.more && <span className={`block text-sm leading-5 font-normal ${over ? "text-ink" : "text-muted"}`}>{tip.more}</span>}
    </p>
  );
}

/** Each mark has its own shape as well as its colour. */
const LOOK: Record<Mark, { box: string; says: string; sign: React.ReactNode }> = {
  right: { box: "bg-raised text-ink", says: "right", sign: <path className="stroke-accent" d="M3 8.500l3.200 3.200L13 5" /> },
  fix: { box: "bg-warn text-accent-ink", says: "needs fixing", sign: <circle className="fill-current stroke-none" cx="8" cy="8" r="3.500" /> },
  hint: { box: "bg-raised text-ink", says: "could be better", sign: <circle className="fill-warn stroke-none" cx="8" cy="8" r="3.500" /> },
  none: { box: "bg-raised/60 text-muted", says: "not available", sign: <path className="stroke-current" d="M4 8h8" /> },
};

/** Level, Distance, Light, Sharp: a row under the picture, or a column beside it. */
export function CheckLabels({ labels, column = false }: { labels: Label[]; column?: boolean }) {
  return (
    <ul aria-label="Checks" className={`flex gap-1.5 ${column ? "flex-col items-start" : "justify-center"}`}>
      {labels.map(({ name, mark }) => (
        <li key={name} data-check={name} data-mark={mark} className={`flex h-7.5 items-center gap-1 rounded-full pr-2.5 pl-2 text-sm font-semibold ${LOOK[mark].box}`}>
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">{LOOK[mark].sign}</svg>
          {name}<span className="sr-only">: {LOOK[mark].says}</span>
        </li>
      ))}
    </ul>
  );
}
