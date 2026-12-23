/**
 * The garage-sale page is a preview, off by default. It is on when the app is built with VITE_GARAGE_PAGE=1, or in
 * one browser after opening "#/garage?preview=on" ("#/garage?preview=off" turns it off again). Nothing is hosted:
 * the page is only made here and downloaded.
 */
const KEY = "studio.flag.garagePage";

export function garagePageOn(): boolean {
  if (import.meta.env.VITE_GARAGE_PAGE === "1") return true;
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

/** Follows "?preview=on" / "?preview=off" in the garage route's query. */
export function setGarageFlagFrom(query: string): void {
  const preview = new URLSearchParams(query).get("preview");
  try {
    if (preview === "on") localStorage.setItem(KEY, "on");
    else if (preview === "off") localStorage.removeItem(KEY);
  } catch {
    // Storage off: the build flag still works
  }
}
