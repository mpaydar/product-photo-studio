import { useEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { applyLook, currentLook, LOOKS } from "../editor/looks";
import { Renderer, type Pictures } from "../editor/render";
import { sizeOf } from "./saving";
import { EbaySizeTip } from "./EbaySizeTip";

/** Ready-made looks, each shown on the person's own photo. */
export function LooksPanel({ state, pictures, pending, onEdit }: {
  state: EditState;
  pictures?: Pictures;
  pending: boolean;
  onEdit: (state: EditState) => void;
}) {
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const [renderer] = useState(() => new Renderer());
  const current = currentLook(state);
  const drawn = useRef(false);

  // Six small drawings, so after the first time they wait until the photo hasn't changed for a moment
  useEffect(() => {
    if (!pictures) return;
    const timer = setTimeout(() => {
      drawn.current = true;
      for (const look of LOOKS) {
        const canvas = canvases.current.get(look.id);
        if (canvas) renderer.render(canvas, applyLook({ ...state, texts: [] }, look), pictures, { maxSide: 240 });
      }
    }, drawn.current ? 150 : 0);
    return () => clearTimeout(timer);
    // The pictures object is new on every render; its contents are what matter
  }, [state, pictures?.photo.image, pictures?.original?.image, renderer]);

  return (
    <div>
      <ul className="flex gap-3 overflow-x-auto [scrollbar-width:none] px-4 pt-1 pb-2 lg:grid lg:grid-cols-2 lg:px-1 lg:-mx-1 lg:overflow-visible">
        {LOOKS.map((look) => {
          const active = look === current;
          return (
            <li key={look.id} className="shrink-0 w-21 lg:w-auto">
              <button type="button" aria-pressed={active} onClick={() => onEdit(applyLook(state, look))} className="block w-full rounded-control outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-panel">
                <span className={`grid place-items-center aspect-square rounded-control overflow-hidden bg-paper border ${active ? "ring-[3px] ring-accent" : ""}`}>
                  <canvas ref={(element) => {
                    if (element) canvases.current.set(look.id, element);
                    else canvases.current.delete(look.id);
                  }} aria-hidden className="size-full object-contain" />
                </span>
                <span className={`block mt-1.5 text-[13px] lg:text-sm font-semibold leading-tight whitespace-nowrap ${active ? "text-accent" : ""}`}>{look.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {(current?.id === "ebay" || sizeOf(state)?.slug === "ebay") && (
        <div className="px-4 lg:px-0 pb-2">
          <EbaySizeTip />
        </div>
      )}
      {pending && <p className="px-4 lg:px-0 pb-1 text-sm text-muted">Choose now. It appears when the background is gone.</p>}
    </div>
  );
}
