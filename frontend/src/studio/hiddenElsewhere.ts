import type { EditState } from "../editor/editState";
import { currentEdit } from "./currentEdit";
import { localEdit } from "./edits";

/**
 * Before one photo is saved from the screen: was it changed in another window or on another device, so that a part
 * hidden there still shows here? Other changes don't matter; what's on the screen is what the seller is saving. A
 * server that doesn't answer `within` this time isn't waited for: a phone shares only soon after the tap. The photo
 * may go then, but as "unasked", which the seller is told. "retaken": the screen shows a picture the photo no longer
 * has; that one never goes, hidden parts or not.
 */
export async function hiddenElsewhere(photo: Parameters<typeof currentEdit>[0], screen: EditState, within = 1500): Promise<"retaken" | "hidden" | "unasked" | "clear"> {
  // A copy from another window of this browser is known also when the server is slow. The server is asked all the same:
  // after "hidden" the seller may save it as it is, which a retaken photo must never be
  const hiddenHere = () => {
    const here = localEdit(photo.key)?.state;
    return here !== undefined && shows(screen, here);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), within); });
  // At the first sign of a change made elsewhere, also when the time runs out before it's certain
  let unsure = false;
  const now = await Promise.race([currentEdit(photo, undefined, () => { unsure = true; }), late]);
  clearTimeout(timer);
  if (now?.kind === "retaken") return "retaken";
  if (hiddenHere()) return "hidden";
  if (!now) return unsure ? "hidden" : "unasked";
  if (now.kind === "unread") return "unasked";
  if (now.kind === "both" || shows(screen, now.state)) return "hidden";
  return now.unasked ? "unasked" : "clear";
}

/** Something hidden in `other` isn't hidden on the screen. */
function shows(screen: EditState, other: EditState): boolean {
  const hidden = new Set((screen.covers ?? []).map((c) => JSON.stringify(c)));
  return (other.covers ?? []).some((c) => !hidden.has(JSON.stringify(c)));
}
