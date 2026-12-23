import { useEffect, useState } from "react";

/**
 * The computer arrangement: 1024 px and wider, or a phone held sideways (under 500 px tall, 640 px or wider),
 * which gets it compacted (UX §17). The same as the lg: and land: variants in index.css.
 */
export const WIDE = "(min-width: 1024px), (min-width: 640px) and (max-height: 499.98px)";
/** A phone held sideways. */
export const LAND = "(min-width: 640px) and (max-height: 499.98px)";
/** A real computer screen, not a sideways phone: index.css's 'desk' variant says the same. */
export const DESK = "(min-width: 1024px) and (min-height: 500px)";

/** Whether a media query matches, followed as it changes. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return matches;
}
