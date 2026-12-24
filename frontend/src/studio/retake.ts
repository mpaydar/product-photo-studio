import { create } from "zustand";
import { useCollages } from "../collage/collages";
import { keepLook, readEditState, type EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { RETAKEN, setSavedEdit, startState, type EditSaver } from "./edits";
import { isRetaken } from "./picture";
import { usePhotos } from "./photos";
import { replacePhoto, undoReplace } from "./server";
import { bringBackMemory, putMemoryAside } from "./textRead";
import { forgetCheck } from "./useTaps";

/**
 * Retake: a new photo replaces this one and keeps its look (UX, "Retake: what the seller sees"). The old photo
 * stays until the server answers. The line lives here, not in the editor, which opens afresh on the new photo.
 */
export type RetakeLine =
  | { kind: "sending"; sent: number; size: number }
  | { kind: "done"; coversDropped: number; collages: string[]; collageCovers: number; queued: boolean }
  | { kind: "undoing" }
  | { kind: "undone" }
  | { kind: "problem"; text: string; again?: File };

interface Retakes {
  lines: Record<string, RetakeLine | undefined>;
  set: (key: string, line: RetakeLine | undefined) => void;
}
export const useRetakes = create<Retakes>((set, get) => ({
  lines: {},
  set: (key, line) => set({ lines: { ...get().lines, [key]: line } }),
}));
const say = (key: string, line: RetakeLine | undefined) => useRetakes.getState().set(key, line);

/** Said before asking for a photo, so nothing is lost: there is nothing to retake yet, or its cutout runs. */
export function retakeBlocked(status: string, imageId: string | undefined): string | undefined {
  if (!imageId) return "Wait until this photo is uploaded, then retake.";
  if (status === "waiting" || status === "removing") return "Wait until this photo's background is removed, then retake.";
  return undefined;
}

function problemText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "busy") return "Wait until this photo's background is removed, then retake.";
    if (isRetaken(err)) return RETAKEN;
    if (err.code === "edit_conflict") return "This photo was changed in another window. Reload the page, then retake.";
    if (err.status === 0) return "Can't reach the server. The old photo is kept.";
    return err.message;
  }
  return "Something went wrong. The old photo is kept.";
}

export async function retakePhoto(key: string, file: File, saver: EditSaver | null, current: EditState) {
  const photo = usePhotos.getState().photos.find((p) => p.key === key);
  const blocked = photo && retakeBlocked(photo.status, photo.imageId);
  if (!photo?.imageId || blocked) return say(key, { kind: "problem", text: blocked ?? "This photo is no longer here." });
  const imageId = photo.imageId;
  say(key, { kind: "sending", sent: 0, size: file.size });
  try {
    // The look the seller sees, even if its save was still waiting (600 ms), so the server keeps that one
    saver?.save(current);
    const base = saver ? await saver.flush() : 0;
    let shown = 0;
    const answer = await replacePhoto(imageId, file, base, (sent, size) => {
      if (Date.now() - shown < 250 && sent < size) return;
      shown = Date.now();
      say(key, { kind: "sending", sent, size });
    });
    // No edit saved on the server yet: the look is kept here, the same way, and saved from here
    const kept = answer.edit.state ? { state: readEditState(answer.edit.state), coversDropped: answer.covers_dropped } : keepLook(current);
    saver?.retire();
    setSavedEdit(key, kept.state, answer.edit.revision, !answer.edit.state, answer.picture);
    forgetCheck(key);
    // Before the editor opens afresh below, or it would start with the old photo's note
    putMemoryAside(key);
    const local = useCollages.getState().retake(imageId, answer.undo_until * 1000);
    const serverCollages = answer.collages.map((c) => c.id);
    say(key, {
      kind: "done",
      coversDropped: kept.coversDropped,
      collages: [...serverCollages, ...local.collages],
      collageCovers: answer.collages.reduce((n, c) => n + c.covers_dropped, 0) + local.coversDropped,
      queued: answer.cutout === "queued",
    });
    // Last: the editor opens afresh on the new photo
    usePhotos.getState().replaced(key, file, { width: answer.width, height: answer.height, cutout: answer.cutout, undoUntil: answer.undo_until * 1000, picture: answer.picture });
  } catch (err) {
    const offline = err instanceof ApiError && err.status === 0;
    say(key, { kind: "problem", text: problemText(err), again: offline ? file : undefined });
  }
}

export async function undoRetake(key: string, saver: EditSaver | null) {
  const photo = usePhotos.getState().photos.find((p) => p.key === key);
  if (!photo?.imageId) return;
  const imageId = photo.imageId;
  say(key, { kind: "undoing" });
  try {
    const base = saver ? await saver.flush() : 0;
    const answer = await undoReplace(imageId, base);
    const state = answer.edit.state ? readEditState(answer.edit.state) : undefined;
    saver?.retire();
    // Never edited before the retake: the start look, not the new photo's, which is still here with any question about it
    setSavedEdit(key, state ?? startState(), answer.edit.revision, false, answer.picture);
    bringBackMemory(key);
    useCollages.getState().undoRetake(imageId);
    say(key, { kind: "undone" });
    usePhotos.getState().unreplaced(key, { width: answer.width, height: answer.height, cutoutRevision: state?.source.cutoutRevision ?? null, picture: answer.picture });
  } catch (err) {
    if (err instanceof ApiError && err.status === 410) {
      usePhotos.getState().forgetUndo(key);
      return say(key, { kind: "problem", text: "The earlier photo is no longer kept. It's kept for 24 hours." });
    }
    say(key, { kind: "problem", text: err instanceof ApiError && err.status === 0 ? "Can't reach the server. Try again in a moment." : problemText(err) });
  }
}

/**
 * What the editor's Undo does: its own last step; with none, just after a retake, the retake (the earlier photo
 * comes back with its hidden parts); else nothing.
 */
export function undoTarget(steps: number, undoUntil: number | undefined, now = Date.now()): "step" | "retake" | "none" {
  if (steps > 0) return "step";
  return undoUntil !== undefined && undoUntil > now ? "retake" : "none";
}

/** The line's words, as UX wrote them. `cutting`: the new photo's cutout hasn't landed yet. */
export function retakeText(line: RetakeLine, cutting = false): { strong?: string; text?: string } {
  if (line.kind === "sending") return { text: "Replacing the photo…" };
  if (line.kind === "undoing") return { text: "Bringing back the earlier photo…" };
  if (line.kind === "undone") return { text: "Earlier photo back, with its edits." };
  if (line.kind === "problem") return { text: line.text };
  const n = line.collages.length;
  const inCollages = n === 0 ? "" : line.collageCovers > 0
    ? ` It's also updated in ${n === 1 ? "1 collage" : `${n} collages`}. Covers there were removed too; check ${n === 1 ? "it" : "them"} before saving.`
    : ` It's also updated in ${n === 1 ? "1 collage" : `${n} collages`}.`;
  if (line.coversDropped > 0) {
    const covers = line.coversDropped === 1 ? "Your cover was removed because the photo changed." : `Your ${line.coversDropped} covers were removed because the photo changed.`;
    return { strong: `New photo in. ${covers}`, text: `Check it for private details again.${inCollages}` };
  }
  // Over the raw photo "kept" would read as false: the look shows once the background is removed
  const strong = line.queued && cutting ? "New photo in. Its look comes back once the background is removed." : "New photo in. Its look is kept.";
  return { strong, text: inCollages.trim() || undefined };
}
