import type { ReactNode } from "react";
import { IconButton } from "../../studio/ui";
import type { Level } from "../level";

/**
 * The top of the camera in the iPhone app: close, what the shot is, and the level's numbers. Clear of the Dynamic
 * Island. Held sideways it's a column on the left, with the labels (children) at its foot. `action`: a button opposite the
 * close button (Whole photo), so it never lies over the picture or a corner of its box.
 */
export function AppTop({ title, level, view, count, onClose, action, children }: {
  title?: string;
  level?: Level;
  /** What the shot's angle is called, shown until there's a level. */
  view?: string;
  /** Photos taken in this opening: said where the shot's name would be, when there is none. */
  count: number;
  onClose: () => void;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const right = level && level.straight && level.atAngle;
  const heading = title ?? (count > 0 ? (count === 1 ? "1 photo" : `${count} photos`) : undefined);
  const { roll, pitch } = level?.tilt ?? { roll: 0, pitch: 0 };
  return (
    <div className="grid shrink-0 grid-cols-[2.75rem_1fr_minmax(2.75rem,auto)] items-center gap-2 bg-paper px-4 pt-[env(safe-area-inset-top)] pb-1 land:col-start-1 land:row-start-1 land:row-span-2 land:flex land:w-41 land:flex-col land:items-start land:pt-4 land:pr-3 land:pb-6 land:pl-[max(1rem,env(safe-area-inset-left))]">
      <IconButton icon="close" label="Close camera" onClick={onClose} />
      <div className="min-w-0 max-w-full text-center land:text-left">
        {heading && <p role={title ? undefined : "status"} className="truncate font-semibold land:line-clamp-2 land:whitespace-normal">{heading}</p>}
        {level
          ? (
            <p aria-label={`Tilt ${Math.round(roll)} degrees, angle ${Math.round(pitch)} degrees`} className={`text-sm tabular-nums ${right ? "text-accent" : "text-muted"}`}>
              {!level.bubble && <><span className="whitespace-nowrap">Level {Math.abs(Math.round(roll))}°</span> · </>}<span className="whitespace-nowrap">Angle {Math.round(pitch)}°</span>
            </p>
          )
          : view && <p className="truncate text-sm text-muted">{view}</p>}
      </div>
      {action}
      {children && <div className="mt-auto">{children}</div>}
    </div>
  );
}
