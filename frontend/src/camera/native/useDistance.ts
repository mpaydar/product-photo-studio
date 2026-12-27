import { useEffect, useRef, useState } from "react";
import type { Box } from "../box";
import { NEAR_TIP, nearAfter, type CheckAnswer, type NearState } from "../checks";
import type { CameraSource, Distance } from "../source";

const POLL_MS = 250;

/**
 * How far the item in the box is, as the phone says it: metres only when it's sure. The phone decides by itself when it
 * measures. `onFree`: it changed its camera, which let go of a held focus. `onNear`: whether the item is far enough for
 * the lens, as measured; undefined without a measurement.
 */
export function useDistance({ source, running, box, onFree, onNear }: { source: CameraSource; running: number | undefined; box: Box | undefined; onFree: () => void; onNear: (near: CheckAnswer | undefined) => void }) {
  const [now, setNow] = useState<Distance>();
  const last = useRef({ box, onFree, onNear });
  useEffect(() => { last.current = { box, onFree, onNear }; });
  const on = useRef<boolean>(undefined);
  const ask = async (still: () => boolean = () => true) => {
    const d = await source.distance?.(last.current.box);
    if (!still()) return;
    if (d && on.current !== undefined && d.on !== on.current) last.current.onFree();
    if (d) on.current = d.on;
    setNow(d);
  };

  // Told only when it changes: undefined, near or far enough
  const nearState = useRef<NearState>(undefined);
  const [near, setNear] = useState<boolean>();
  useEffect(() => {
    nearState.current = nearAfter(nearState.current, now, performance.now());
    setNear(nearState.current?.near);
  }, [now]);
  useEffect(() => last.current.onNear(near === undefined ? undefined : near ? { id: "near", ok: false, tip: NEAR_TIP } : { id: "near", ok: true }), [near]);
  useEffect(() => () => last.current.onNear(undefined), []);

  useEffect(() => {
    if (running === undefined) return;
    let over = false, timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (!document.hidden) await ask(() => !over);
      if (!over) timer = setTimeout(() => void look(), document.hidden ? POLL_MS * 4 : POLL_MS);
    };
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
      on.current = undefined;
      setNow(undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, running]);

  const busy = useRef(false);
  const zoomTo = async (zoom: number) => {
    if (busy.current) return;
    busy.current = true;
    await source.setZoom(zoom);
    await ask();
    busy.current = false;
  };
  return { now, zoomTo };
}
