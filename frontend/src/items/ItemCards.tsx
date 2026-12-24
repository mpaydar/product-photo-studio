import { useState } from "react";
import { photoUrl } from "../studio/server";
import { buttonClass } from "../studio/ui";
import { folderName, isFolder, photoCount, stackOf, working } from "./folders";
import { nextShot, progress, type Item } from "./shots";

/** Started items: more than one photo, or a shot placed beyond the main one. */
export const started = (item: Item) => item.photo_ids.length > 1 || item.category !== null;

/**
 * Home's items (UX Items G-home): the latest one as the Continue card with its next shot, then a card per item
 * with the main photo, "+N", its name and "n of m shots".
 */
export function ItemCards({ items, onNewFolder, onDropPhotos }: { items: Item[]; onNewFolder?: () => void; onDropPhotos?: DropPhotos }) {
  const shown = items.filter(isFolder).sort((a, b) => String((b as { last_used_at?: string }).last_used_at ?? "").localeCompare(String((a as { last_used_at?: string }).last_used_at ?? "")));
  if (!shown.length) return onNewFolder ? <section aria-label="Folders"><ul className={TILES}><NewFolderTile onClick={onNewFolder} /></ul></section> : null;
  const [latest] = shown;
  const next = nextShot(latest);
  return (
    <section aria-label="Folders" className="space-y-3">
      <h2 className="text-lg font-semibold">Folders</h2>
      {next && (
        <div className="rounded-sheet bg-panel border p-3 flex flex-wrap items-center gap-3">
          <img src={photoUrl(latest.photo_ids[0], { preview: true })} alt="" className="size-14 rounded-control object-cover" />
          <p className="flex-1 min-w-40 text-sm"><span className="font-semibold">{folderName(latest, 0)}</span> · {progress(latest).done} of {progress(latest).total} shots</p>
          <a href={`#/item/${latest.id}/walk${next.kind === "shot" ? `?shot=${encodeURIComponent(next.shot.id)}` : "?shot=wear"}`}
            className={`${buttonClass("primary")} text-[14px] leading-tight py-2 text-center`}>
            {next.kind === "shot" ? `Take the next shot: ${next.shot.title}` : "Any wear to show?"}
          </a>
          <a href={`#/item/${latest.id}`} className={`${buttonClass("plain")} text-[14px]`}>Open item</a>
        </div>
      )}
      <FolderTiles folders={shown} onDropPhotos={onDropPhotos} />
    </section>
  );
}

// Phone: 2 a row, about 160 px. Computer: 4 or 5 a row, about 220 px
const TILES = "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fill,minmax(13.75rem,1fr))] gap-3";

/** Home's photos dragged on a computer carry their keys under this type. */
export const PHOTOS_TYPE = "application/x-studio-photos";
export type DropPhotos = (folder: Item, name: string, keys: string[]) => void;

/**
 * A folder looks like a pile of prints: the main photo on top, two more fanned behind it. On a computer, photos
 * dragged from Home's grid can be let go on a tile to put them in (UX folders: a second way besides the button).
 */
export function FolderTiles({ folders, onDropPhotos }: { folders: Item[]; onDropPhotos?: DropPhotos }) {
  const [over, setOver] = useState<string>();
  const ours = (e: React.DragEvent) => !!onDropPhotos && e.dataTransfer.types.includes(PHOTOS_TYPE);
  return (
    <ul className={TILES}>
      {folders.map((f, i) => {
        const stack = stackOf(f);
        const name = folderName(f, i);
        return (
          <li key={f.id} data-folder={f.id}
            className={`rounded-card motion-safe:transition-[box-shadow,transform] ${over === f.id ? "ring-2 ring-accent bg-accent/10 scale-[1.03]" : ""}`}
            onDragEnter={(e) => ours(e) && (e.preventDefault(), setOver(f.id))}
            onDragOver={(e) => {
              if (!ours(e)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(undefined)}
            onDrop={(e) => {
              if (!ours(e)) return;
              e.preventDefault();
              setOver(undefined);
              try {
                const keys = JSON.parse(e.dataTransfer.getData(PHOTOS_TYPE)) as string[];
                if (keys.length) onDropPhotos!(f, name, keys);
              } catch {
                // Not ours after all
              }
            }}>
            <a href={`#/item/${f.id}`} aria-label={`${name}, ${photoCount(f.photo_ids.length)}${working(f) ? ", still being worked on" : ""}`}
              className="group block rounded-card outline-none focus-visible:ring-2 ring-accent p-1">
              <span className="relative block aspect-square mx-2 mt-2">
                {stack.slice(1).reverse().map((id, k) => (
                  <img key={id} src={photoUrl(id, { preview: true })} alt=""
                    className={`absolute inset-0 size-full object-cover rounded-control border bg-paper shadow-sm ${k === stack.length - 2 ? "rotate-6 translate-x-1.5" : "-rotate-6 -translate-x-1.5"}`} />
                ))}
                {stack[0] && <img src={photoUrl(stack[0], { preview: true })} alt="" className="absolute inset-0 size-full object-contain rounded-control border bg-paper shadow" />}
                {working(f) && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-accent ring-2 ring-panel" />}
              </span>
              <span className="block px-1 pt-2.5 pb-1 text-sm">
                <span className="block truncate font-medium">{name}</span>
                <span className="block text-muted">{photoCount(f.photo_ids.length)}</span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** The first time there are photos but no folders. */
function NewFolderTile({ onClick }: { onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick}
        className="w-full aspect-square rounded-card border-2 border-dashed border-control text-left p-4 flex flex-col justify-end outline-none focus-visible:ring-2 ring-accent">
        <span className="font-semibold">New folder</span>
        <span className="text-sm text-muted">Group a listing&apos;s photos</span>
      </button>
    </li>
  );
}
