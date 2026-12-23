/**
 * Feature flags. Every flag is off unless it is switched on at build time (VITE_<NAME>=1) or, for trying a
 * build out, in this browser: localStorage "flag.<name>" = "1".
 */
export type Flag = "printCatalog";

const BUILD: Record<Flag, string | undefined> = {
  printCatalog: import.meta.env.VITE_PRINT_CATALOG,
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
