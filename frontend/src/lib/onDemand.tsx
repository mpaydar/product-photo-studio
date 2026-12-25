import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Button } from "../studio/ui";
import { loadOnce } from "./loadOnce";

/**
 * A component whose code is fetched when it's first shown, or earlier with preload(), so Home doesn't wait for it.
 * Unlike React.lazy, one that's already here shows at once, without a flash of `waiting`. When its file can't be
 * fetched (no connection, or the app was updated while this page was open) it says so, with a button to reload.
 * floating: for a part that lies over the page. Its message does too; in the page it would be below what is seen.
 */
export function onDemand<P extends object>(load: () => Promise<ComponentType<P>>, waiting: ReactNode = null, { floating = false } = {}) {
  const code = loadOnce(load);
  function OnDemand(props: P) {
    const [, setArrived] = useState(false);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (code.ready()) return;
      let gone = false;
      code.start().then(() => !gone && setArrived(true), () => !gone && setFailed(true));
      return () => { gone = true; };
    }, []);
    const Ready = code.ready();
    if (Ready) return <Ready {...props} />;
    if (!failed) return waiting;
    return (
      <div role="alert" className={floating
        ? "fixed z-50 inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto max-w-3xl rounded-sheet bg-panel shadow-float border p-5 space-y-3"
        : "page-words space-y-3"}>
        <p>This part of the app couldn't be loaded. Check your connection, then reload the page.</p>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    );
  }
  /** Fetches it ahead of time. A failure is only told once it's needed. */
  return Object.assign(OnDemand, { preload: () => void code.start().catch(() => {}) });
}
