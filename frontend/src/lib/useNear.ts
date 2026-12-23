import { useEffect, useState, type RefObject } from "react";

/**
 * Whether an element is on screen or within half a screen of it; once it has been, it stays so. The browser's own lazy
 * loading starts far earlier, some three phone screens ahead.
 */
export function useNear(ref: RefObject<Element | null>): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near || !ref.current) return;
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "50% 0px" });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [near, ref]);
  return near;
}
