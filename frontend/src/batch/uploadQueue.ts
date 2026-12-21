import { ApiError } from "../lib/http";

export type UploadState = "waiting" | "uploading" | "uploaded" | "failed";

export interface Upload<R> {
  /** Built from path, size and modified time, so the same file is recognised if it is added again. */
  key: string;
  file: File;
  relativePath: string;
  state: UploadState;
  attempts: number;
  error?: string;
  /** False when sending the same file again can't help. */
  retryable?: boolean;
  result?: R;
}

export interface UploadSnapshot<R> {
  uploads: Upload<R>[];
  paused: boolean;
}

export interface AddResult {
  added: number;
  duplicates: File[];
  unsupported: File[];
}

interface Options<R> {
  upload: (upload: { key: string; file: File; relativePath: string }, signal: AbortSignal) => Promise<R>;
  /** Keys already in the batch, for example after reopening it. */
  existingKeys?: Iterable<string>;
  concurrency?: number;
  /** Tries per file before it counts as failed. */
  maxAttempts?: number;
  retryDelayMs?: (attempt: number) => number;
}

const SUPPORTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Checks the type first: iPhones can send a photo converted to JPEG that still has a .heic name. */
export const isSupported = (file: File) =>
  SUPPORTED_TYPES.includes(file.type) || (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name));

export const uploadKey = (file: File, relativePath: string) => `${relativePath}|${file.size}|${file.lastModified}`;

/** Connection problems, timeouts and a busy or failing server can pass. Other refusals won't. */
export function canRetry(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status === 0 || err.status === 408 || err.status === 429 || err.status >= 500;
}

/** Uploads files a few at a time. One failure never stops the others. */
export class UploadQueue<R> {
  private snapshot: UploadSnapshot<R> = { uploads: [], paused: false };
  private listeners = new Set<() => void>();
  private known: Set<string>;
  private running = new Map<string, AbortController>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private options: Required<Omit<Options<R>, "existingKeys">>;

  constructor({ existingKeys = [], ...options }: Options<R>) {
    this.known = new Set(existingKeys);
    this.options = {
      concurrency: 3,
      maxAttempts: 3,
      retryDelayMs: (attempt) => 1000 * 2 ** (attempt - 1),
      ...options,
    };
  }

  // Arrow functions, so both can be passed straight to useSyncExternalStore
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** True while closing the page would lose files that haven't been sent. */
  get active(): boolean {
    return this.snapshot.uploads.some((u) => u.state === "waiting" || u.state === "uploading");
  }

  add(files: { file: File; relativePath?: string }[]): AddResult {
    const result: AddResult = { added: 0, duplicates: [], unsupported: [] };
    const added: Upload<R>[] = [];
    for (const { file, relativePath = file.name } of files) {
      const key = uploadKey(file, relativePath);
      if (!isSupported(file)) result.unsupported.push(file);
      else if (this.known.has(key)) result.duplicates.push(file);
      else {
        this.known.add(key);
        added.push({ key, file, relativePath, state: "waiting", attempts: 0 });
      }
    }
    result.added = added.length;
    if (added.length > 0) this.update({ uploads: [...this.snapshot.uploads, ...added] });
    this.fill();
    return result;
  }

  /** Lets current uploads finish and starts no new ones, for example while offline. */
  pause() {
    this.update({ paused: true });
  }

  resume() {
    this.update({ paused: false });
    this.fill();
  }

  retry(key: string) {
    this.retryWhere((u) => u.key === key);
  }

  /** Retries every failed upload that has a chance of working. */
  retryFailed() {
    this.retryWhere((u) => u.retryable === true);
  }

  /** Stops and forgets a file, so it can be added again. */
  remove(key: string) {
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    this.known.delete(key);
    const controller = this.running.get(key);
    this.running.delete(key);
    this.update({ uploads: this.snapshot.uploads.filter((u) => u.key !== key) });
    controller?.abort();
    this.fill();
  }

  /** Stops everything that hasn't finished. Uploaded files stay. */
  cancel() {
    for (const u of this.snapshot.uploads.filter((u) => u.state !== "uploaded").reverse()) this.remove(u.key);
  }

  private retryWhere(match: (u: Upload<R>) => boolean) {
    this.update({
      uploads: this.snapshot.uploads.map((u) =>
        u.state === "failed" && match(u)
          ? { ...u, state: "waiting", attempts: 0, error: undefined, retryable: undefined }
          : u,
      ),
    });
    this.fill();
  }

  private fill() {
    if (this.snapshot.paused) return;
    for (const u of this.snapshot.uploads) {
      if (this.running.size >= this.options.concurrency) return;
      if (u.state === "waiting" && !this.running.has(u.key) && !this.timers.has(u.key)) void this.start(u);
    }
  }

  private async start({ key, file, relativePath, attempts }: Upload<R>) {
    const controller = new AbortController();
    const attempt = attempts + 1;
    this.running.set(key, controller);
    this.patch(key, { state: "uploading", attempts: attempt });
    let outcome: Partial<Upload<R>>;
    try {
      const result = await this.options.upload({ key, file, relativePath }, controller.signal);
      outcome = { state: "uploaded", result };
    } catch (err) {
      const retryable = canRetry(err);
      if (retryable && attempt < this.options.maxAttempts) outcome = { state: "waiting" };
      else outcome = { state: "failed", retryable, error: err instanceof Error ? err.message : "Upload failed." };
    }
    // The file was removed while it was uploading
    if (this.running.get(key) !== controller) return;
    this.running.delete(key);
    if (outcome.state === "waiting") {
      this.timers.set(
        key,
        setTimeout(() => {
          this.timers.delete(key);
          this.fill();
        }, this.options.retryDelayMs(attempt)),
      );
    }
    this.patch(key, outcome);
    this.fill();
  }

  private patch(key: string, changes: Partial<Upload<R>>) {
    this.update({ uploads: this.snapshot.uploads.map((u) => (u.key === key ? { ...u, ...changes } : u)) });
  }

  private update(changes: Partial<UploadSnapshot<R>>) {
    this.snapshot = { ...this.snapshot, ...changes };
    for (const listener of this.listeners) listener();
  }
}
