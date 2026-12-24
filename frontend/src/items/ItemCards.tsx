import { photoUrl } from "../studio/server";
import { buttonClass } from "../studio/ui";
import { categoryLabel } from "./CategoryPicker";
import { nextShot, progress, type Item } from "./shots";

/** Started items: more than one photo, or a shot placed beyond the main one. */
export const started = (item: Item) => item.photo_ids.length > 1 || item.category !== null;

/**
 * Home's items (UX Items G-home): the latest one as the Continue card with its next shot, then a card per item
 * with the main photo, "+N", its name and "n of m shots".
 */
export function ItemCards({ items }: { items: Item[] }) {
  const shown = items.filter(started).sort((a, b) => String((b as { last_used_at?: string }).last_used_at ?? "").localeCompare(String((a as { last_used_at?: string }).last_used_at ?? "")));
  if (!shown.length) return null;
  const [latest] = shown;
  const next = nextShot(latest);
  const name = (i: Item) => i.title || categoryLabel(i.category);
  return (
    <section aria-label="Your items" className="space-y-3">
      <h2 className="text-lg font-semibold">Your items</h2>
      {next && (
        <div className="rounded-sheet bg-panel border p-3 flex flex-wrap items-center gap-3">
          <img src={photoUrl(latest.photo_ids[0], { preview: true })} alt="" className="size-14 rounded-control object-cover" />
          <p className="flex-1 min-w-40 text-sm"><span className="font-semibold">{name(latest)}</span> · {progress(latest).done} of {progress(latest).total} shots</p>
          <a href={`#/item/${latest.id}/walk${next.kind === "shot" ? `?shot=${encodeURIComponent(next.shot.id)}` : "?shot=wear"}`}
            className={`${buttonClass("primary")} text-[14px] leading-tight py-2 text-center`}>
            {next.kind === "shot" ? `Take the next shot: ${next.shot.title}` : "Any wear to show?"}
          </a>
          <a href={`#/item/${latest.id}`} className={`${buttonClass("plain")} text-[14px]`}>Open item</a>
        </div>
      )}
      <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {shown.map((i) => (
          <li key={i.id} className="rounded-control border bg-panel overflow-hidden">
            <a href={`#/item/${i.id}`} className="block outline-none focus-visible:ring-2 ring-inset ring-accent">
              <span className="relative block">
                <img src={photoUrl(i.photo_ids[0], { preview: true })} alt="" className="aspect-square w-full object-contain bg-paper" />
                {i.photo_ids.length > 1 && <span className="absolute right-1.5 bottom-1.5 rounded-full bg-toast text-ink text-xs font-medium px-2 py-0.5">+{i.photo_ids.length - 1}</span>}
              </span>
              <span className="block px-3 py-2.5 text-sm">
                <span className="block truncate font-medium">{name(i)}</span>
                <span className="block text-muted">{i.photo_ids.length} {i.photo_ids.length === 1 ? "photo" : "photos"} · {progress(i).done} of {progress(i).total} shots</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
