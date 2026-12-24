/**
 * Feature flags. Every flag is off unless it is switched on at build time (VITE_<NAME>=1) or, for trying a
 * build out, in this browser: localStorage "flag.<name>" = "1".
 */
export type Flag = "printCatalog" | "straightEdge";

const BUILD: Record<Flag, string | undefined> = {
  printCatalog: import.meta.env.VITE_PRINT_CATALOG,
  // Until the server draws strokes with an edge (edit version 4), saving one would be refused
  straightEdge: import.meta.env.VITE_STRAIGHT_EDGE,
};

export function flagOn(flag: Flag, storage: Pick<Storage, "getItem"> | undefined = safeStorage()): boolean {
  if (BUILD[flag] === "1") return true;
  try {
    return storage?.getItem(`flag.${flag}`) === "1";
  } catch {
    return false;
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

const read = (key: string): boolean => {
  try {
    return localStorage.getItem(`flag:${key}`) === "1";
  } catch {
    return false;
  }
};
/** "Split into items" review: VITE_SPLIT_REVIEW=1 at build time, or localStorage "flag:split" = "1". */
export const splitReviewOn = (): boolean => import.meta.env.VITE_SPLIT_REVIEW === "1" || read("split");
