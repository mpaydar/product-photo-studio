/**
 * The confirmation shows where the photos went (UX folders, "Putting photos in a folder"): they fly into the
 * folder's tile, which bumps once. With reduced motion nothing moves; the toast says it alone.
 */

const MOST = 6; // more than this and it's a blur: the first 6 fly, the tile's count says the rest
const WAIT_MS = 2500; // a new folder's tile appears once Home has the folders again

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Where each photo is now, read at once: Home changes as soon as the move lands. */
type From = { src: string; rect: DOMRect };
export function photosAt(keys: string[]): From[] {
  return keys.flatMap((key) => {
    const at = document.querySelector<HTMLElement>(`[data-photo-key="${CSS.escape(key)}"]`);
    const img = at?.querySelector<HTMLImageElement>("img");
    const rect = at?.getBoundingClientRect();
    // Off screen, it would fly in from nowhere
    return img?.currentSrc && rect && rect.bottom > 0 && rect.top < innerHeight ? [{ src: img.currentSrc, rect }] : [];
  }).slice(0, MOST);
}

const tileOf = async (folderId: string) => {
  const until = performance.now() + WAIT_MS;
  for (;;) {
    const tile = document.querySelector<HTMLElement>(`[data-folder="${CSS.escape(folderId)}"]`);
    if (tile || performance.now() > until) return tile ?? undefined;
    await new Promise((r) => setTimeout(r, 100));
  }
};

/** Flies the photos (from photosAt) into the folder's tile, then bumps it. Finished when the bump is. */
export async function flyInto(folderId: string, from: From[] = []): Promise<void> {
  if (still()) return;
  const tile = await tileOf(folderId);
  if (!tile) return;
  tile.scrollIntoView({ block: "nearest", behavior: "smooth" });
  await new Promise((r) => setTimeout(r, from.length ? 250 : 0));
  const to = tile.getBoundingClientRect();
  const flights = from.map(({ src, rect }, i) => {
    const img = Object.assign(document.createElement("img"), { src, alt: "" });
    img.setAttribute("aria-hidden", "true");
    Object.assign(img.style, {
      position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
      objectFit: "cover", borderRadius: "12px", zIndex: "60", pointerEvents: "none", boxShadow: "0 8px 24px rgb(0 0 0 / .35)",
    });
    document.body.append(img);
    const dx = to.left + to.width / 2 - (rect.left + rect.width / 2);
    const dy = to.top + to.height / 2 - (rect.top + rect.height / 2);
    const scale = Math.min(to.width / rect.width, to.height / rect.height) * 0.4;
    return img.animate([
      { transform: "translate(0, 0) scale(1)", opacity: 1 },
      { transform: `translate(${dx * 0.6}px, ${dy * 0.6 - 40}px) scale(${(1 + scale) / 2})`, opacity: 1, offset: 0.6 },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.2 },
    ], { duration: 600, delay: i * 70, easing: "cubic-bezier(.5,0,.75,0)", fill: "forwards" }).finished
      .catch(() => undefined).finally(() => img.remove());
  });
  await Promise.all(flights);
  await tile.animate([{ transform: "scale(1)" }, { transform: "scale(1.08)" }, { transform: "scale(1)" }],
    { duration: 320, easing: "ease-out" }).finished.catch(() => undefined);
  tile.dataset.bumped = String(Number(tile.dataset.bumped ?? 0) + 1); // for the browser checks
}
