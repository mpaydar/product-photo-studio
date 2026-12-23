import { edit, newEditState, readEditState, type EditState } from "../editor/editState";
import { lastSize, withSize } from "./saving";
import { ApiError } from "../lib/http";
import { getEdit, putEdit } from "./server";

/**
 * Edits are kept in this browser at once, and on the server shortly after. The server's copy survives
 * a cleared browser and is what batches are drawn from.
 */
interface LocalEdit {
  state: EditState;
  /** The server's revision these edits started from. */
  base: number;
  /** Not on the server yet. */
  unsent: boolean;
}

const storageKey = (key: string) => `studio.edit.${key}`;

function readLocal(key: string): LocalEdit | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) ?? "null");
    return saved && { state: readEditState(saved.state), base: Number(saved.base) || 0, unsent: saved.unsent === true };
  } catch {
    return undefined;
  }
}

function writeLocal(key: string, edit: LocalEdit) {
  try {
    localStorage.setItem(storageKey(key), JSON.stringify(edit));
  } catch {
    // Storage is full or switched off: the server still has a copy
  }
}

/** A new photo starts white, at the size chosen last (eBay the first time). */
export function startState(): EditState {
  const state: EditState = { ...newEditState(), background: { kind: "color", color: "#ffffff" } };
  return edit(state, withSize(state, lastSize()));
}

export const loadLocalEdit = (key: string): EditState | undefined => readLocal(key)?.state;

export function forgetEdit(key: string) {
  try {
    localStorage.removeItem(storageKey(key));
  } catch {
    // Nothing was stored
  }
}

/** The server's edit after a retake or its undo, which replaces this browser's copy. */
export function setSavedEdit(key: string, state: EditState, revision: number, unsent = false) {
  writeLocal(key, { state, base: revision, unsent });
}

/** After a photo was uploaded again the server knows none of its edits. */
export function restartEdit(key: string) {
  const local = readLocal(key);
  if (local) writeLocal(key, { ...local, base: 0, unsent: true });
}

/** Saves one photo's edits. One request at a time; changes made meanwhile are sent afterwards. */
/** How soon an edit that couldn't be saved is sent again. */
export const RETRY_MS = 10_000;

export class EditSaver {
  private sending = false;
  private blocked = false;
  private readonly key: string;
  private readonly imageId: string;
  private readonly onProblem: (message: string) => void;

  constructor(key: string, imageId: string, onProblem: (message: string) => void) {
    this.key = key;
    this.imageId = imageId;
    this.onProblem = onProblem;
  }

  /** Edits saved from another window or device since this browser last saved, if any. */
  async newer(): Promise<EditState | undefined> {
    try {
      const { revision, state } = await getEdit(this.imageId);
      const local = readLocal(this.key);
      if (revision === (local?.base ?? 0)) {
        void this.send();
        return undefined;
      }
      if (state === null) return undefined;
      const newer = readEditState(state);
      writeLocal(this.key, { state: newer, base: revision, unsent: false });
      return newer;
    } catch {
      return undefined; // Offline, or a server without saved edits: this browser's copy is used
    }
  }

  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryLater() {
    if (this.retryTimer !== undefined) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.send();
    }, RETRY_MS);
  }

  /**
   * Sends what is waiting and answers the server's revision, for requests that must start from it (retake).
   * Throws what the save threw, such as an edit conflict.
   */
  async flush(): Promise<number> {
    for (let i = 0; i < 300 && this.sending; i++) await new Promise((r) => setTimeout(r, 100));
    // Never a second save beside a slow one, and never a retake from an older look: the caller says it's offline
    if (this.sending) throw new ApiError("Can't reach the server.", 0);
    if (this.blocked) throw new ApiError("This photo was changed in another window. Reload the page, then retake.", 409, { code: "edit_conflict" });
    const local = readLocal(this.key);
    if (local?.unsent) {
      const base = await putEdit(this.imageId, local.state, local.base);
      const now = readLocal(this.key);
      if (now) writeLocal(this.key, { state: now.state, base, unsent: JSON.stringify(now.state) !== JSON.stringify(local.state) });
      return base;
    }
    return local?.base ?? 0;
  }

  /** The photo is being deleted: nothing more is sent, also not a save that was waiting or due again. */
  stop() {
    this.blocked = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  save(state: EditState) {
    const local = readLocal(this.key);
    if (local && JSON.stringify(local.state) === JSON.stringify(state)) return;
    writeLocal(this.key, { state, base: local?.base ?? 0, unsent: true });
    void this.send();
  }

  private async send() {
    if (this.sending || this.blocked) return;
    this.sending = true;
    try {
      for (let local = readLocal(this.key); local?.unsent; local = readLocal(this.key)) {
        const sent = JSON.stringify(local.state);
        const base = await putEdit(this.imageId, local.state, local.base);
        const now = readLocal(this.key);
        if (!now) return; // Deleted meanwhile
        writeLocal(this.key, { state: now.state, base, unsent: JSON.stringify(now.state) !== sent });
      }
    } catch (err) {
      if (!(err instanceof ApiError) || err.status >= 500 || err.status === 0) {
        // Offline or the server restarting: tried again shortly, and with the next change
        this.retryLater();
        return;
      }
      if (err.status === 404) {
        // The photo is gone (deleted here or elsewhere): nothing to save it to, so it isn't tried again
        this.stop();
      } else if (err.code === "edit_conflict") {
        this.blocked = true;
        this.onProblem("This photo was changed in another window. Reload the page to continue from there.");
      } else if (err.status === 413 || err.status === 422) {
        this.blocked = true;
        this.onProblem(`These edits can't be saved on the server. ${err.message}`);
      }
      else this.retryLater();
    } finally {
      this.sending = false;
    }
  }
}
