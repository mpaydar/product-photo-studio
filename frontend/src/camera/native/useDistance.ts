import { useEffect, useRef, useState } from "react";
import type { Box } from "../box";
import { NEAR_TIP, nearAfter, type CheckAnswer, type NearState } from "../checks";
import type { CameraSource, Distance } from "../source";

const POLL_MS = 250;
/** A zoom change says so once it takes this long; without an answer it has failed after the second; the third is how long that's said. */
const SLOW_MS = 300, ANSWER_MS = 6000, FAILED_MS = 4000;
/** After a change, for the new camera to find focus and light. */
const SETTLE_MS = 500;

/**
 * How far the item in the box is, as the phone says it: metres only when it's sure. The phone decides by itself when it
 * measures. `onFree`: it changed its camera, which let go of a held focus. `onNear`: whether the item is far enough for
 * the lens, as measured; undefined without a measurement. `wish`: the zoom it's changing to. `said`: that this takes a
 * moment, or (`failed`) that it didn't work. `taking`: a photo is being taken, and the phone changes no camera then, so
 * the wish waits for it. `onChanging`: whether the shutter should wait, until a moment after the change.
 */
export function useDistance({ source, running, box, taking, onChanging, onFree, onNear }: { source: CameraSource; running: number | undefined; box: Box | undefined; taking: boolean; onChanging: (changing: boolean) => void; onFree: () => void; onNear: (near: CheckAnswer | undefined) => void }) {
  const [now, setNow] = useState<Distance>();
  const last = useRef({ box, taking, onChanging, onFree, onNear });
  useEffect(() => { last.current = { box, taking, onChanging, onFree, onNear }; });
  const on = useRef<boolean>(undefined);
  const ask = async (still: () => boolean = () => true) => {
    const d = await source.distance?.(last.current.box);
    if (!still()) return;
    if (d && on.current !== undefined && d.on !== on.current) last.current.onFree();
    if (d) on.current = d.on;
    setNow(d);
  };

  // A new start of the camera ends what the last one was changing (`turn`)
  const turn = useRef({}), wanted = useRef<number>(undefined);
  const [wish, setWish] = useState<number>(), [slow, setSlow] = useState(false), [refused, setRefused] = useState<number>();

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
      turn.current = {};
      wanted.current = undefined;
      setWish(undefined);
      setSlow(false);
      setRefused(undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, running]);

  const zoomTo = async (zoom: number) => {
    const busy = wanted.current !== undefined;
    wanted.current = zoom;
    setWish(zoom);
    setRefused(undefined);
    if (busy) return; // the one under way goes on to it
    const mine = turn.current, still = () => turn.current === mine;
    const slowly = setTimeout(() => still() && setSlow(true), SLOW_MS);
    let to = zoom, done = false;
    do {
      while (still() && last.current.taking) await new Promise((r) => setTimeout(r, 50));
      if (!still()) break;
      to = wanted.current;
      let late: ReturnType<typeof setTimeout>;
      done = await Promise.race([source.setZoom(to), new Promise<false>((r) => { late = setTimeout(() => r(false), ANSWER_MS); })]).finally(() => clearTimeout(late));
      if (still()) await ask(still);
    } while (still() && wanted.current !== to);
    clearTimeout(slowly);
    if (!still()) return;
    wanted.current = undefined;
    setWish(undefined);
    setSlow(false);
    if (!done) setRefused(to);
  };
  useEffect(() => {
    if (wish !== undefined) return last.current.onChanging(true);
    const t = setTimeout(() => last.current.onChanging(false), SETTLE_MS);
    return () => clearTimeout(t);
  }, [wish]);
  useEffect(() => {
    if (refused === undefined) return;
    const t = setTimeout(() => setRefused(undefined), FAILED_MS);
    return () => clearTimeout(t);
  }, [refused]);
  // Not when the camera got there after all
  const failed = refused !== undefined && now?.zoom !== refused;
  const said = failed ? `Couldn't switch to ${refused}x. Try again` : slow && wish !== undefined ? `Switching to ${wish}x…` : undefined;
  return { now, zoomTo, wish, said, failed };
}
