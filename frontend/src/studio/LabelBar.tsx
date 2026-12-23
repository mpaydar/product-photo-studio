/**
 * [Edit text] [Remove label] right under a chosen label, or over it when there's no room below; never off its
 * area. Used on the editor's stage, and made to be used for the collage's labels too.
 * `box`: the label's box in the area's own pixels; `area`: the size of the positioned parent it sits in.
 */
export function LabelBar({ box, area, onEdit, onRemove }: {
  box: { left: number; top: number; width: number; height: number };
  area: { width: number; height: number };
  onEdit: () => void;
  onRemove: () => void;
}) {
  const width = 250;
  const left = Math.max(8, Math.min(area.width - width - 8, box.left + box.width / 2 - width / 2));
  const below = box.top + box.height + 10;
  const top = below + 48 <= area.height - 8 ? below : Math.max(8, box.top - 58);
  const button = "flex-1 min-h-11 rounded-full font-semibold outline-none focus-visible:ring-2 ring-inset ring-accent";
  return (
    // Its own taps: never a tap on the picture under it
    <div role="toolbar" aria-label="Chosen text" data-text-actions className="absolute z-10 flex gap-1 p-1 rounded-full bg-toast shadow-float"
      style={{ left, top, width }} onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" onClick={onEdit} className={`${button} text-ink`}>Edit text</button>
      <button type="button" onClick={onRemove} className={`${button} text-warn`}>Remove label</button>
    </div>
  );
}
