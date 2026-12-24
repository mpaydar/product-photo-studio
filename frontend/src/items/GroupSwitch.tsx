import { setGroupingOn, useGrouping } from "./grouper";

/** "Group photos taken together": on by default; off, every photo starts its own item as before. */
export function GroupSwitch() {
  const enabled = useGrouping((s) => s.enabled);
  return (
    <label data-group-switch className="flex items-center gap-3 min-h-11 mb-3 text-sm cursor-pointer w-fit">
      <input type="checkbox" role="switch" checked={enabled} onChange={(e) => setGroupingOn(e.target.checked)}
        className="size-5 accent-[var(--color-accent)] shrink-0" />
      <span>Group photos taken together</span>
    </label>
  );
}
