import { postJson, request } from "../lib/http";

/**
 * "Is this your item?", asked once about each new photo's cutout. The server keeps the answer (item_check), so it
 * holds on every device; only "pending" asks, and a server without the field never does.
 */
export type ItemCheck = "pending" | "legacy" | Answer;
/** "yes" is the button; "implied" is Save, a look, another tool or Enter. Neither ever tells the server the item is confirmed. */
export type Answer = "yes" | "implied" | "no_tapped" | "skipped";
/** Kept on our own server, to tune the question: never photo data. */
export type CheckEvent = "yes" | "no" | "save_unanswered" | "fix_after_yes";

/** Answers given in this visit: the question stays away at once, also when the server can't be told. */
const given = new Map<string, Answer>();

/** What the photo's item_check is now, from the server's word and what was answered here since. */
export function checkOf(imageId: string, server: string | null | undefined): ItemCheck | undefined {
  if (!server) return undefined;
  return given.get(imageId) ?? (server as ItemCheck);
}

/** The photo was retaken, or the one before brought back: what was answered was about another picture. */
export const forgetAnswer = (imageId: string) => void given.delete(imageId);

/** `keep` gets the answer at once, and what the server kept once it says. Never waited for, never an error. */
export async function answerCheck(imageId: string, answer: Answer, keep: (check: ItemCheck) => void): Promise<void> {
  const before = given.get(imageId);
  if (answer === "implied" && before && before !== "implied") return;
  given.set(imageId, answer);
  keep(answer);
  try {
    const res = await request(`/api/images/${imageId}/item-check`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer }) });
    const kept = ((await res.json()) as { item_check?: ItemCheck }).item_check;
    // Another answer, or a retake, came meanwhile: this one says nothing any more
    if (!kept || kept === "pending" || given.get(imageId) !== answer) return;
    if (kept !== "legacy") given.set(imageId, kept);
    keep(kept);
  } catch {
    // Not told: it may ask once more in another visit
  }
}

export function logCheck(imageId: string, event: CheckEvent, since?: number): void {
  const seconds = since === undefined ? undefined : Math.min(86_400, Math.max(0, Math.round((Date.now() - since) / 1000)));
  void postJson(`/api/images/${imageId}/item-check/events`, { event, ...(seconds !== undefined && { seconds }) }).catch(() => {});
}
