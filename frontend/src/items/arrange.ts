/** The folder's grid (UX folders, "Inside a folder"): moving one photo to another place, and the numbers it shows. */

/** The order with the photo at `from` moved to `to` (both indexes in the order as it is). */
export function moveTo(order: string[], from: number, to: number): string[] {
  if (from === to || from < 0 || from >= order.length) return order;
  const next = order.filter((_, i) => i !== from);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, order[from]);
  return next;
}

/** "01", "02"… as the saved files are numbered. */
export const number = (i: number) => String(i + 1).padStart(2, "0");

/** The index a point lands on among tiles laid out in rows: the nearest tile's centre. */
export function slotAt(x: number, y: number, rects: { left: number; top: number; width: number; height: number }[]): number {
  let best = -1;
  let far = Infinity;
  rects.forEach((r, i) => {
    const d = (x - (r.left + r.width / 2)) ** 2 + (y - (r.top + r.height / 2)) ** 2;
    if (d < far) [best, far] = [i, d];
  });
  return best;
}

/** What a screen reader hears after a move. */
export const movedLine = (i: number, total: number) => `Moved to ${i + 1} of ${total}${i === 0 ? ", the main photo" : ""}.`;
