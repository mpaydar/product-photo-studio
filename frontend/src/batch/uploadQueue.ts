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
  /** Set when no file can be sent any more, for example because the server's disk is full. */
  stopped?: { code: string; message: string };
}

export type SkipReason = "type" | "heic" | "size" | "duplicate";

export interface AddResult {
  added: number;
  skipped: { file: File; reason: SkipReason }[];
}

interface Options<R> {
  upload: (upload: { key: string; file: File; relativePath: string }, signal: AbortSignal) => Promise<R>;
  concurrency?: number;
  /** Tries per file before it counts as failed. */
  maxAttempts?: number;
  retryDelayMs?: (attempt: number) => number;
}

const SUPPORTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Refusals that apply to every file, so sending the rest is pointless. */
const STOP_CODES = ["storage_full", "batch_full", "batch_cancelled"];

/** Checks the type first: iPhones can send a photo converted to JPEG that still has a .heic name. */
export const isSupported = (file: File) =>
  SUPPORTED_TYPES.includes(file.type) || (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name));

function skipReason(file: File): SkipReason | undefined {
  if (isSupported(file)) return file.size > MAX_FILE_BYTES ? "size" : undefined;
  return /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name) ? "heic" : "type";
}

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
  /** Files added in this session. The server recognises files from earlier ones by their content. */
  private known = new Set<string>();
  private running = new Map<string, AbortController>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Holds every file back while the server asks for time. */
  private hold?: { until: number; timer: ReturnType<typeof setTimeout> };
  private options: Required<Options<R>>;

  constructor(options: Options<R>) {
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
    if (this.snapshot.stopped) return false;
    return this.snapshot.uploads.some((u) => u.state === "waiting" || u.state === "uploading");
  }

  add(files: { file: File; relativePath?: string }[]): AddResult {
    const result: AddResult = { added: 0, skipped: [] };
    const added: Upload<R>[] = [];
    for (const { file, relativePath = file.name } of files) {
      const key = uploadKey(file, relativePath);
      const reason = skipReason(file) ?? (this.known.has(key) ? "duplicate" : undefined);
      if (reason) result.skipped.push({ file, reason });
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

  /** Also starts again after a stop, for example once there is space. */
  resume() {
    this.update({ paused: false, stopped: undefined });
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

  private stop(err: ApiError) {
    this.update({ stopped: { code: err.code ?? "storage_full", message: err.message } });
  }

  private holdFor(ms: number) {
    const until = Date.now() + ms;
    if (this.hold && this.hold.until >= until) return;
    clearTimeout(this.hold?.timer);
    const timer = setTimeout(() => {
      this.hold = undefined;
      this.fill();
    }, ms);
    this.hold = { until, timer };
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
    if (this.snapshot.paused || this.snapshot.stopped || this.hold) return;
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
    let delay = 0;
    try {
      const result = await this.options.upload({ key, file, relativePath }, controller.signal);
      outcome = { state: "uploaded", result };
    } catch (err) {
      const retryable = canRetry(err);
      if (this.running.get(key) === controller && err instanceof ApiError) {
        if (err.status === 507 || STOP_CODES.includes(err.code ?? "")) {
          // Not this file's fault, so it waits for a restart with its tries intact
          this.running.delete(key);
          this.stop(err);
          this.patch(key, { state: "waiting", attempts });
          return;
        }
        if (err.retryAfterMs !== undefined) this.holdFor(err.retryAfterMs);
        else delay = this.options.retryDelayMs(attempt);
      }
      if (retryable && attempt < this.options.maxAttempts) outcome = { state: "waiting" };
      else outcome = { state: "failed", retryable, error: err instanceof Error ? err.message : "Upload failed." };
    }
    // The file was removed while it was uploading
    if (this.running.get(key) !== controller) return;
    this.running.delete(key);
    if (outcome.state === "waiting" && delay > 0) {
      this.timers.set(
        key,
        setTimeout(() => {
          this.timers.delete(key);
          this.fill();
        }, delay),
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
