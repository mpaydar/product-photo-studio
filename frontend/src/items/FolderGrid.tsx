import { useEffect, useRef, useState } from "react";
import { photoUrl } from "../studio/server";
import { moveTo, movedLine, number, slotAt } from "./arrange";

type Props = {
  order: string[];
  /** The seller arranged them (custom_order): "Back to shot order" shows */
  arranged: boolean;
  onArrange: (order: string[]) => void;
  onShotOrder: () => void;
};

const HOLD_MS = 300; // a phone's long press, so a swipe still scrolls the page
const MOVE_PX = 6; // a mouse drag starts once the pointer has moved this far

/**
 * The folder's photos in the order they'll be saved, numbered 01, 02… (UX folders, "Inside a folder"). Drag one
 * to another place: with a mouse at once, on a phone after a long press. On a keyboard: Space picks one up, the
 * arrow keys move it, Space or Enter puts it down, Escape puts it back.
 */
export function FolderGrid({ order, arranged, onArrange, onShotOrder }: Props) {
  const [shown, setShown] = useState(order);
  const [dragging, setDragging] = useState<string>();
  const [lifted, setLifted] = useState<{ id: string; from: string[] }>();
  const [said, setSaid] = useState("");
  const grid = useRef<HTMLOListElement>(null);
  const press = useRef<{ id: string; x: number; y: number; timer?: number; touch: boolean; from: string[] }>(undefined);
  const offset = useRef({ x: 0, y: 0 });
  const [at, setAt] = useState({ x: 0, y: 0 });
  // The order on screen now, for the window's pointer handlers
  const now = useRef(shown);
  now.current = shown;

  // The server's order, unless a move is in hand
  useEffect(() => {
    if (!dragging && !lifted) setShown(order);
  }, [order, dragging, lifted]);

  // While a finger drags, the page doesn't scroll under it
  useEffect(() => {
    if (!dragging) return;
    const hold = (e: TouchEvent) => e.preventDefault();
    window.addEventListener("touchmove", hold, { passive: false });
    return () => window.removeEventListener("touchmove", hold);
  }, [dragging]);

  const tiles = () => [...(grid.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? [])].map((t) => t.getBoundingClientRect());

  const start = (id: string) => {
    navigator.vibrate?.(10);
    setDragging(id);
  };

  const finish = (from: string[], order: string[]) => {
    setDragging(undefined);
    press.current = undefined;
    if (order.join() === from.join()) return;
    setSaid(movedLine(order.indexOf(dragged.current ?? ""), order.length));
    onArrange(order);
  };
  const dragged = useRef<string>(undefined);

  const onPointerDown = (id: string) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || lifted) return;
    const rect = e.currentTarget.getBoundingClientRect();
    offset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setAt({ x: rect.left, y: rect.top });
    const touch = e.pointerType !== "mouse";
    press.current = { id, x: e.clientX, y: e.clientY, touch, from: shown };
    dragged.current = id;
    if (touch) press.current.timer = window.setTimeout(() => start(id), HOLD_MS);
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p) return;
      if (!dragging) {
        const far = Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_PX;
        // A finger that moves before the long press is scrolling; a mouse that moves is dragging
        if (far && p.touch) {
          clearTimeout(p.timer);
          press.current = undefined;
        } else if (far) start(p.id);
        return;
      }
      setAt({ x: e.clientX - offset.current.x, y: e.clientY - offset.current.y });
      const to = slotAt(e.clientX, e.clientY, tiles());
      const from = now.current.indexOf(p.id);
      if (to >= 0 && to !== from) setShown(moveTo(now.current, from, to));
    };
    const up = () => {
      const p = press.current;
      if (!p) return;
      clearTimeout(p.timer);
      if (dragging) finish(p.from, now.current);
      else press.current = undefined;
    };
    const cancel = () => {
      const p = press.current;
      if (!p) return;
      clearTimeout(p.timer);
      if (dragging) {
        setShown(p.from);
        setDragging(undefined);
      }
      press.current = undefined;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  });

  const onKeyDown = (id: string) => (e: React.KeyboardEvent<HTMLElement>) => {
    const i = shown.indexOf(id);
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (!lifted) {
        setLifted({ id, from: shown });
        return setSaid(`Picked up photo ${i + 1}. Use the arrow keys to move it, then Space to put it down.`);
      }
      const from = lifted.from;
      setLifted(undefined);
      dragged.current = id;
      setDragging(undefined);
      if (shown.join() !== from.join()) {
        setSaid(movedLine(i, shown.length));
        onArrange(shown);
      } else setSaid("Put down where it was.");
      return;
    }
    if (e.key === "Escape" && lifted) {
      setShown(lifted.from);
      setLifted(undefined);
      return setSaid("Put back where it was.");
    }
    if (!lifted) return;
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const to = Math.max(0, Math.min(shown.length - 1, i + step));
    setShown(moveTo(shown, i, to));
    setSaid(`${to + 1} of ${shown.length}`);
    // Focus follows the photo to its new place
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-tile="${id}"]`)?.focus());
  };

  return (
    <section aria-label="Photos in the order they'll be saved" className="p-3 lg:px-0">
      <p className="text-sm text-muted mb-2">
        {shown.length > 1 ? "Saved in this order. Drag a photo to move it." : "1 photo."}
        {arranged && shown.length > 1 && (
          <button type="button" className="ml-1 min-h-11 px-1 rounded-control text-accent underline outline-none focus-visible:ring-2 ring-accent"
            onClick={onShotOrder}>Back to shot order</button>
        )}
      </p>
      <ol ref={grid} className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2 select-none">
        {shown.map((id, i) => {
          const held = dragging === id || lifted?.id === id;
          return (
            <li key={id} className="relative">
              <button type="button" data-tile={id} aria-label={`Photo ${number(i)}${i === 0 ? ", main photo" : ""}`}
                aria-pressed={lifted?.id === id} aria-roledescription="movable photo"
                onPointerDown={onPointerDown(id)} onKeyDown={onKeyDown(id)} onContextMenu={(e) => e.preventDefault()}
                className={`block w-full aspect-square rounded-control overflow-hidden bg-panel outline-none focus-visible:ring-2 ring-accent motion-safe:transition-transform ${
                  held ? "opacity-30 ring-2 ring-accent" : ""} ${shown.length > 1 ? "cursor-grab touch-manipulation" : ""}`}>
                <img src={photoUrl(id, { preview: true })} alt="" draggable={false} className="size-full object-cover pointer-events-none" />
              </button>
              <span aria-hidden className="absolute left-1 top-1 rounded-full bg-paper/85 px-1.5 text-xs font-semibold tabular-nums">{number(i)}</span>
              {i === 0 && <span aria-hidden className="absolute right-1 top-1 rounded-full bg-accent text-paper px-1.5 text-xs font-semibold">Main</span>}
            </li>
          );
        })}
      </ol>
      {/* The photo under the finger or pointer, following it */}
      {dragging && (
        <img src={photoUrl(dragging, { preview: true })} alt="" aria-hidden draggable={false}
          className="fixed z-50 pointer-events-none size-24 rounded-control object-cover shadow-xl ring-2 ring-accent motion-safe:scale-105"
          style={{ left: at.x, top: at.y }} />
      )}
      <p role="status" aria-live="polite" className="sr-only">{said}</p>
    </section>
  );
}
