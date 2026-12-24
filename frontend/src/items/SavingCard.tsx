import type { StudioPhoto } from "../studio/photos";
import { photoUrl } from "../studio/server";

/**
 * Save folder's progress, made to be seen (the user asked for it graphical): the photos waiting on the left, each
 * one done flying into the folder, which bumps and counts. A bar and the words say the same, for screen readers.
 */
export function SavingCard({ photos, name, done, total }: { photos: StudioPhoto[]; name: string; done: number; total: number }) {
  const shown = photos.filter((p) => p.imageId);
  const waiting = shown.slice(done, done + 4);
  const landed = done > 0 ? shown[Math.min(done, shown.length) - 1] : undefined;
  const thumb = (p: StudioPhoto) => photoUrl(p.imageId!, { preview: true });
  return (
    <div data-saving-card className="rounded-control border bg-paper p-3 space-y-3">
      <div className="@container relative flex items-center gap-3 h-20">
        <div aria-hidden className="flex-1 min-w-0 flex items-center gap-2 overflow-hidden">
          {waiting.map((p, i) => (
            <img key={p.key} src={thumb(p)} alt="" className="size-14 shrink-0 rounded-control object-cover border bg-panel"
              style={{ opacity: 1 - i * 0.2 }} />
          ))}
        </div>
        {landed && (
          <img key={`fly-${done}`} aria-hidden src={thumb(landed)} alt=""
            className="absolute left-0 top-3 size-14 rounded-control object-cover border shadow-float motion-safe:animate-[fly-into-folder_650ms_ease-in_forwards] motion-reduce:hidden" />
        )}
        <div aria-hidden key={`bump-${done}`} className="relative shrink-0 size-20 grid place-items-center motion-safe:animate-[folder-bump_300ms_ease-out_550ms]">
          <svg viewBox="0 0 64 52" className="size-18 text-accent">
            <path d="M4 10a6 6 0 0 1 6-6h14l6 6h24a6 6 0 0 1 6 6v26a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="currentColor" opacity=".25" />
            <path d="M4 18h56v24a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="currentColor" />
          </svg>
          <span className="absolute bottom-3 inset-x-0 text-center text-sm font-bold text-accent-ink tabular-nums">{done}</span>
        </div>
      </div>
      <div className="h-1.5 rounded-full bg-panel overflow-hidden" aria-hidden>
        <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${total ? (100 * done) / total : 0}%` }} />
      </div>
      <p className="text-sm"><span className="font-semibold">{name}</span> · {done < total ? `${done} of ${total} photos ready` : `Saving ${total} photos…`}</p>
    </div>
  );
}
