import { useEffect, useState } from "react";

/** eBay's picture policy (id=4370), checked by Market research [S]. */
const LEAST = 500;
const SEEN = "studio.ebaySizeTip";
const seen = () => {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false;
  }
};

/** `px`: the photo's longest side, as it was taken. */
export const ebaySizeLine = (px: number) =>
  `eBay needs at least ${LEAST} px and recommends about 1600 px. This photo is ${px} px${px < LEAST ? ", below eBay's minimum" : ""}.`;

/** In Save, under the eBay size: the first time on this device, and always for a photo that is too small. */
export function EbaySizeTip({ px }: { px: number }) {
  const [first] = useState(() => !seen());
  useEffect(() => {
    try {
      localStorage.setItem(SEEN, "1");
    } catch {
      // Shown again next time, which costs nothing
    }
  }, []);
  if (!first && px >= LEAST) return null;
  return <p className={`text-sm ${px < LEAST ? "text-warn" : "text-muted"}`}>{ebaySizeLine(px)}</p>;
}
