import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ShotLabel } from "../native/ShotLabel";
import { photoUrl } from "../../studio/server";
import type { StudioPhoto } from "../../studio/photos";
import { Button, IconButton } from "../../studio/ui";
import { notesOf, type ShotResult, type Sign, type TakenWith } from "./shotResult";

/** One photo of this opening of the camera. */
export interface ShotShown {
  key: string;
  photo: StudioPhoto;
  /** A small copy, there as soon as it's made. */
  small?: string;
  taken?: TakenWith;
  result: ShotResult;
}

const BADGE: Partial<Record<Sign, { box: string; sign: React.ReactNode }>> = {
  good: { box: "bg-accent text-accent-ink", sign: <path d="M3.500 8.500l3 3L12.500 5" /> },
  look: { box: "bg-warn text-accent-ink", sign: <circle className="fill-current stroke-none" cx="8" cy="8" r="3" /> },
  failed: { box: "bg-warn text-accent-ink", sign: <path d="M4.500 4.500l7 7M11.500 4.500l-7 7" /> },
};
/** A tick, a dot or a cross: its shape says it as well as its colour. */
function Badge({ sign, className = "" }: { sign: Sign; className?: string }) {
  const look = BADGE[sign];
  return look ? (
    <span aria-hidden="true" data-shot-sign={sign} className={`shot-pop grid size-6 place-items-center rounded-full border-2 border-paper ${look.box} ${className}`}>
      <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.500" strokeLinecap="round" strokeLinejoin="round">{look.sign}</svg>
    </span>
  ) : null;
}

/** The photo, then its real cutout on the checkerboard once the server has it. The photo stays until that has loaded. */
function ShotPicture({ shot, large = false }: { shot: ShotShown; large?: boolean }) {
  const { photo, small, result } = shot;
  const cut = photo.status === "ready" && !photo.stopped && photo.imageId && photo.cutoutRevision ? photoUrl(photo.imageId, { revision: photo.cutoutRevision, [large ? "preview" : "medium"]: true }) : undefined;
  const [loaded, setLoaded] = useState<string>();
  const there = !!cut && loaded === cut;
  return (
    <span className={`relative block size-full overflow-hidden ${there ? "checkerboard" : "bg-raised"}`}>
      {small && !there && <img src={small} alt="" className={`absolute inset-0 size-full ${large ? "object-contain" : "object-cover"}`} />}
      {cut && <img key={cut} src={cut} alt="" data-shot-cutout={there || undefined} onLoad={() => setLoaded(cut)} className={`absolute inset-0 size-full object-contain ${there ? "shot-reveal" : "opacity-0"}`} />}
      {result.sign === "working" && <span aria-hidden="true" className="shot-sweep absolute inset-0" />}
    </span>
  );
}

/**
 * Beside the shutter in the iPhone app: the photo just taken, a ring that turns while its background is removed, then
 * the cutout with a tick, a dot (look at it) or a cross (failed). Its place is kept from the start, so nothing moves.
 */
export function ShotPreview({ shot, earlierFailed = 0, count, saving, boxRef, onOpen }: {
  shot?: ShotShown;
  /** Set when `shot` isn't the newest photo but an earlier one that failed: how many did. */
  earlierFailed?: number;
  /** Photos in this opening. */
  count: number;
  /** The phone is still handing over the photo. */
  saving: boolean;
  boxRef: React.RefObject<HTMLDivElement | null>;
  onOpen: () => void;
}) {
  const sign = shot?.result.sign;
  const busy = saving || sign === "working";
  const caption = saving ? "Hold still" : earlierFailed ? `${earlierFailed} failed` : shot?.result.short;
  return (
    <div ref={boxRef} data-shot-preview={saving ? "saving" : sign ?? "none"} className="relative size-14 shrink-0">
      {(shot || saving) && (
        <button type="button" disabled={!shot} onClick={onOpen} aria-label={shot ? `${earlierFailed ? "An earlier photo" : "Last photo"}: ${shot.result.text}. Open it large` : "Taking the photo"}
          className="absolute inset-0 rounded-2xl outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-paper active:opacity-80">
          <span className="block size-full overflow-hidden rounded-2xl">{shot && !saving ? <ShotPicture key={shot.key} shot={shot} /> : <span className="block size-full bg-raised" />}</span>
          <svg aria-hidden="true" viewBox="0 0 56 56" fill="none" strokeWidth="3" className={`absolute inset-0 size-full overflow-visible ${(sign === "look" || sign === "failed") && !saving ? "stroke-warn" : "stroke-control"}`}>
            <rect x="0" y="0" width="56" height="56" rx="16" />
            {busy && <rect x="0" y="0" width="56" height="56" rx="16" pathLength="100" strokeDasharray="28 72" strokeLinecap="round" className="shot-ring stroke-accent" />}
          </svg>
        </button>
      )}
      {shot && !saving && <Badge key={`${shot.key}${sign}`} sign={shot.result.sign} className="pointer-events-none absolute -right-2 -bottom-1.5" />}
      {count > 1 && <span aria-hidden="true" className="pointer-events-none absolute -left-2 -top-2 grid h-5.5 min-w-5.5 place-items-center rounded-full border-2 border-paper bg-ink px-1 text-xs font-bold tabular-nums text-paper">{count}</span>}
      {caption && <span aria-hidden="true" data-shot-caption className={`absolute left-0 top-full mt-1.5 whitespace-nowrap text-xs leading-4 font-semibold ${!saving && (sign === "look" || sign === "failed") ? "text-warn" : "text-ink"}`}>{caption}</span>}
    </div>
  );
}

/** "Photo taken": the photo where the camera's picture was, for a moment, then it shrinks into the preview. Takes no taps. */
export function ShotLanding({ src, from, to, onDone }: { src: string; from: DOMRect; to: DOMRect; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null), done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el?.animate || !from.width || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return done.current();
    const x = to.x + to.width / 2 - from.x - from.width / 2, y = to.y + to.height / 2 - from.y - from.height / 2;
    const a = el.animate([
      { transform: "none", opacity: 1 },
      { transform: "none", opacity: 1, offset: 0.6, easing: "cubic-bezier(0.5, 0, 0.2, 1)" },
      { transform: `translate(${x}px, ${y}px) scale(${to.width / from.width})`, opacity: 0.4 },
    ], { duration: 850 });
    a.onfinish = () => done.current();
    return () => { a.onfinish = null; a.cancel(); };
  }, [src, from, to]);
  return (
    <div ref={box} aria-hidden="true" data-shot-landing className="pointer-events-none fixed z-10 overflow-hidden rounded-lg" style={{ left: from.x, top: from.y, width: from.width, height: from.height }}>
      <img src={src} alt="" className="size-full object-cover" />
      <span className="absolute inset-0 grid place-items-center">
        <span className="shot-pop flex items-center gap-2 rounded-full bg-toast/90 py-2 pr-5 pl-2 text-[20px] font-semibold text-ink">
          <span className="grid size-9 place-items-center rounded-full bg-accent text-accent-ink">
            <svg viewBox="0 0 16 16" className="size-6" fill="none" stroke="currentColor" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round"><path d="M3.500 8.500l3 3L12.500 5" /></svg>
          </span>
          Photo taken
        </span>
      </span>
    </div>
  );
}

/** One photo large, over the camera (which stays on behind it): its cutout, what was found, and what to do next. */
export function ShotView({ shots, at, onAt, onRetry, onEdit, onClose }: {
  shots: ShotShown[];
  at: string;
  onAt: (key: string) => void;
  onRetry: (key: string) => void;
  onEdit?: (key: string) => void;
  onClose: () => void;
}) {
  const shot = shots.find((s) => s.key === at);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.focus(); }, []);
  if (!shot) return null;
  const { sign, text, more } = shot.result;
  const notes = notesOf(shot.photo, shot.taken, text);
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label="Your photo" data-shot-view
      className="rise-in absolute inset-0 z-20 flex flex-col gap-3 bg-paper px-4 pt-[env(safe-area-inset-top)] pb-[calc(env(safe-area-inset-bottom)+0.75rem)] outline-none land:grid land:grid-cols-[minmax(0,1fr)_18rem] land:grid-rows-[minmax(0,1fr)_auto_auto] land:pt-3 land:pr-[max(1rem,env(safe-area-inset-right))] land:pl-[max(1rem,env(safe-area-inset-left))]">
      <IconButton icon="close" label="Back to the camera" className="self-start land:absolute land:right-[max(1rem,env(safe-area-inset-right))] land:top-3" onClick={onClose} />
      <div className="min-h-0 flex-1 overflow-hidden rounded-2xl land:row-span-3"><ShotPicture key={shot.key} shot={shot} large /></div>
      <div className="flex shrink-0 flex-col items-center gap-1 text-center land:self-end">
        <p role="status" className={`flex items-center justify-center gap-2 text-[18px] leading-6 font-semibold ${sign === "good" ? "text-accent" : sign === "look" || sign === "failed" ? "text-warn" : "text-ink"}`}><Badge sign={sign} className="shrink-0" /><span>{text}</span></p>
        {more && <p className="text-sm text-balance text-muted">{more}</p>}
        {notes.map((n) => <p key={n} className="text-sm text-muted">{n}</p>)}
        <ShotLabel id={shot.photo.imageId} />
      </div>
      {shots.length > 1 && (
        <ul aria-label="Photos just taken" className="flex shrink-0 gap-2 overflow-x-auto p-1 land:max-w-72">
          {shots.map((s, i) => (
            <li key={s.key}><button type="button" aria-label={`Photo ${i + 1}: ${s.result.text}`} aria-pressed={s.key === at} onClick={() => onAt(s.key)}
              className={`relative block size-14 overflow-hidden rounded-xl border-2 outline-none focus-visible:ring-2 ring-accent ${s.key === at ? "border-accent" : "border-line"}`}>
              <ShotPicture shot={s} /><Badge sign={s.result.sign} className="absolute right-0 bottom-0" />
            </button></li>
          ))}
        </ul>
      )}
      <div className="grid shrink-0 grid-cols-2 gap-3 land:grid-cols-1">
        {sign === "failed" ? <Button icon="turn" className="min-h-13" onClick={() => onRetry(shot.key)}>Try again</Button>
          : onEdit ? <Button className="min-h-13" onClick={() => onEdit(shot.key)}>Edit photo</Button> : <span />}
        <Button kind="primary" icon="camera" className="min-h-13 px-3! whitespace-nowrap" onClick={onClose}>{sign === "look" ? "Take another" : "Next photo"}</Button>
      </div>
    </div>
  );
}
