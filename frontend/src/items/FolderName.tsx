import { useEffect, useRef, useState } from "react";

/** The folder's name (tap to rename) and how many photos it holds (UX folders, "Inside a folder"). */
export function FolderName({ name, count, onRename }: { name: string; count: number; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  const done = (keep: boolean) => {
    setEditing(false);
    const next = draft.trim().slice(0, 200);
    if (keep && next && next !== name) onRename(next);
  };
  const photos = `${count} photo${count === 1 ? "" : "s"}`;
  if (editing) return (
    <form className="flex-1 min-w-0" onSubmit={(e) => (e.preventDefault(), done(true))}>
      <label className="sr-only" htmlFor="folder-name">Folder name</label>
      <input id="folder-name" ref={field} value={draft} maxLength={200} enterKeyHint="done" autoComplete="off"
        onChange={(e) => setDraft(e.target.value)} onBlur={() => done(true)}
        onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), done(false))}
        className="w-full min-h-11 px-2 rounded-control bg-panel border text-lg font-bold outline-none focus-visible:ring-2 ring-accent" />
    </form>
  );
  return (
    <div className="flex-1 min-w-0">
      <h1 className="min-w-0">
        <button type="button" aria-label={`${name}. Rename`} onClick={() => (setDraft(name), setEditing(true))}
          className="max-w-full min-h-11 -my-1 px-1 rounded-control text-left text-lg font-bold truncate block outline-none focus-visible:ring-2 ring-accent hover:bg-panel">
          {name} <span aria-hidden className="text-muted text-sm font-normal">✎</span>
        </button>
      </h1>
      <p className="px-1 text-sm text-muted tabular-nums" data-photo-count>{photos}</p>
    </div>
  );
}
