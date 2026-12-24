import { carryTool } from "./tools";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { categoryName, type Category } from "../listing/listing";
import { entryFor, useListings } from "../listing/listings";
import { itemName, neighbour, placeLine } from "./photoOrder";
import { usePhotos, type StudioPhoto } from "./photos";
import type { StageSwipe } from "./Stage";
import { takesArrows } from "./shortcuts";
import { swipeStep } from "./swipe";
import { photoUrl } from "./server";
import { Icon } from "./ui";

const SETTLE_MS = 200;
/** Room beside the photo frame that fits a chevron outside it. */
const MARGIN_FOR_CHEVRON = 52;
/** After a touch on the stage, the phone's chevrons stay at full strength this long. */
const LIT_MS = 2000;
const BOUNCE_PX = 24;
const BOUNCE_MS = 160;

/** Its saved look; before it was ever opened, the server's small cutout (or photo). */
const peekUrl = (p: StudioPhoto) => p.thumb ?? (p.imageId ? photoUrl(p.imageId, { revision: p.cutoutRevision, preview: true }) : undefined);

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The photo before and after this one, in home's order, and a way to open them. Edits are saved first. */
export function usePhotoSwitch(photo: StudioPhoto, from: string | undefined, saveNow: () => void) {
  const photos = usePhotos((s) => s.photos);
  const entries = useListings((s) => s.entries);
  const owners = useListings((s) => s.items);
  const nameOf = (p: StudioPhoto | undefined) => p && itemName(entryFor({ entries, items: owners }, p.key)?.listing, p.name, (c) => categoryName(c as Category));
  const prev = neighbour(photos, photo.key, -1);
  const next = neighbour(photos, photo.key, 1);
  const go = (step: -1 | 1) => {
    const to = step === 1 ? next : prev;
    if (!to) return false;
    // Written on this device at once, and sent from there, so switching never drops an edit
    saveNow();
    carryTool();
    window.location.replace(`#/photo/${to.key}${from ? `?from=${encodeURIComponent(from)}` : ""}`);
    return true;
  };
  return { prev, next, prevName: nameOf(prev), nextName: nameOf(next), place: placeLine(photos, photo.key), go };
}

export type PhotoSwitch = ReturnType<typeof usePhotoSwitch>;

/**
 * The stage, which follows a sideways swipe with the neighbour's saved look beside it, and the chevrons at its
 * edges. `active`: no tool but Looks is open and nothing covers the stage. Logic and layout only.
 */
export function SwitchingStage({ switcher, active, nav = active, keys = true, children }: {
  switcher: PhotoSwitch;
  active: boolean;
  /** The chevrons and ← →, also with a tool open; swiping stays for Looks (`active`). */
  nav?: boolean;
  /** Off while a sheet is open, so PageUp and PageDown never switch photo behind it. */
  keys?: boolean;
  children: (swipe: StageSwipe | undefined) => ReactNode;
}) {
  const { prev, next, prevName, nextName, go } = switcher;
  const [offset, setOffset] = useState(0);
  const [moving, setMoving] = useState<number>();
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  // The phone's chevrons: faint until the stage is touched, beside the frame when there is room
  const [lit, setLit] = useState(false);
  const litTimer = useRef<number>(undefined);
  const [frame, setFrame] = useState<{ left: number; right: number }>();
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    window.clearTimeout(litTimer.current);
  }, []);
  const touchStart = () => {
    window.clearTimeout(litTimer.current);
    setLit(true);
  };
  const touchEnd = () => {
    window.clearTimeout(litTimer.current);
    litTimer.current = window.setTimeout(() => setLit(false), LIT_MS);
  };

  const settle = (to: number, ms: number, then?: () => void) => {
    if (reducedMotion()) {
      setMoving(undefined);
      setOffset(0);
      then?.();
      return;
    }
    setMoving(ms);
    setOffset(to);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (then) then();
      else setMoving(undefined);
    }, ms);
  };
  const bounce = (step: -1 | 1) => settle(-step * BOUNCE_PX, BOUNCE_MS / 2, () => settle(0, BOUNCE_MS / 2));

  const swipe: StageSwipe | undefined = active
    ? {
        onFrame: setFrame,
        onMove: (dx, blocked) => {
          setMoving(undefined);
          // At an end, or with an item too wide to swipe past, the photo only gives a little
          setOffset(blocked || (dx > 0 && !prev) || (dx < 0 && !next) ? Math.sign(dx) * Math.min(Math.abs(dx) / 3, BOUNCE_PX) : dx);
        },
        onEnd: (track, blocked) => {
          const step = track && swipeStep(track);
          const width = box.current?.clientWidth ?? 0;
          if (!step) return settle(0, SETTLE_MS);
          if (blocked || !(step === 1 ? next : prev)) return bounce(step);
          settle(-step * width, SETTLE_MS, () => go(step));
        },
      }
    : undefined;

  // ← → whenever nothing covers the stage; PageUp and PageDown always. Never in a field, or on a slider, radio or tab.
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      // A focused slider, radio or field moves with these keys itself (← → on Brightness never switch photo)
      if (!keys || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || takesArrows(e.target)) return;
      const step = e.key === "PageDown" || (nav && e.key === "ArrowRight") ? 1 : e.key === "PageUp" || (nav && e.key === "ArrowLeft") ? -1 : undefined;
      if (!step) return;
      e.preventDefault();
      if (!go(step)) bounce(step);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  const peek = (p: StudioPhoto | undefined, side: -1 | 1) =>
    p && offset * side < 0 && (
      <div aria-hidden className="absolute inset-y-0 w-full grid place-items-center bg-paper" style={{ left: `${side * 100}%` }}>
        {peekUrl(p) && <img src={peekUrl(p)} alt="" className="max-w-[90%] max-h-[90%] object-contain" />}
      </div>
    );
  const outside = frame && frame.left >= MARGIN_FOR_CHEVRON && frame.right >= MARGIN_FOR_CHEVRON;
  const chevron = (side: -1 | 1) => {
    const to = side === 1 ? next : prev;
    const name = side === 1 ? nextName : prevName;
    const label = to ? `${side === 1 ? "Next" : "Previous"} photo: ${name}` : side === 1 ? "Last photo" : "First photo";
    // In the margin beside the frame when it is wide enough, else on the frame's edge
    const place = outside ? { [side === 1 ? "right" : "left"]: (side === 1 ? frame.right : frame.left) / 2 - 22 } : undefined;
    return (
      <button type="button" aria-label={label} title={label} disabled={!to} onClick={() => go(side)} style={place}
        className={`group/chev absolute top-1/2 -translate-y-1/2 ${side === 1 ? "right-1" : "left-1"} z-20 grid place-items-center size-11 rounded-full text-ink outline-none transition-opacity
          pointer-fine:bg-panel/90 pointer-fine:shadow-float pointer-fine:focus-visible:ring-2 ring-accent pointer-fine:disabled:opacity-40 pointer-fine:opacity-0 pointer-fine:group-hover/switch:opacity-100 pointer-fine:focus-visible:opacity-100
          pointer-coarse:disabled:hidden`}>
        {/* On the phone: a 32 px circle inside the 44 px target, faint until the stage is touched or it has focus */}
        <span className={`grid place-items-center rounded-full pointer-coarse:size-8 pointer-coarse:shadow-float pointer-coarse:group-focus-visible/chev:ring-2 pointer-coarse:group-focus-visible/chev:bg-panel ${lit ? "pointer-coarse:bg-panel" : "pointer-coarse:bg-panel/55"}`}>
          <span className={`${side === 1 ? "rotate-180" : ""} pointer-coarse:scale-75`}><Icon name="back" /></span>
        </span>
      </button>
    );
  };
  return (
    <div ref={box} className="group/switch relative flex-1 min-w-0 min-h-0 flex overflow-hidden" onPointerDownCapture={touchStart} onPointerUpCapture={touchEnd} onPointerCancelCapture={touchEnd}>
      <div className="relative flex-1 min-w-0 min-h-0 flex" style={{ transform: offset ? `translateX(${offset}px)` : undefined, transition: moving ? `transform ${moving}ms ease-out` : undefined }}>
        {children(swipe)}
        {peek(prev, -1)}
        {peek(next, 1)}
      </div>
      {nav && (prev || next) && chevron(-1)}
      {nav && (prev || next) && chevron(1)}
    </div>
  );
}
