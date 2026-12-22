export class ApiError extends Error {
  status: number;
  /** The server's stable error code, such as "storage_full". */
  code?: string;
  /** How long the server asked us to wait before trying again. */
  retryAfterMs?: number;
  constructor(message: string, status: number, details: { code?: string; retryAfterMs?: number } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = details.code;
    this.retryAfterMs = details.retryAfterMs;
  }
}

function fallbackMessage(status: number): string {
  if (status === 404) return "That image is no longer on the server. Please upload it again.";
  if (status === 413) return "That file is too large.";
  if (status === 415) return "That file type isn't supported. Use JPG, PNG, or WebP.";
  if (status === 429 || status === 503) return "The server is busy. Please try again in a moment.";
  if (status === 502 || status === 504) return "Can't reach the server. Is the backend running?";
  return `Something went wrong on the server (error ${status}).`;
}

/** Finds a readable message in either error format: {error: {message}} or FastAPI's {detail}. */
export function errorMessage(status: number, body: unknown): string {
  if (body && typeof body === "object") {
    const { error, detail } = body as { error?: { message?: unknown }; detail?: unknown };
    if (typeof error?.message === "string") return error.message;
    // FastAPI's validation errors are arrays meant for developers, so only strings are shown.
    if (typeof detail === "string" && detail !== "Image not found") return detail;
  }
  return fallbackMessage(status);
}

/** Retry-After holds either seconds or a date. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const ms = /^\d+$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isNaN(ms) ? undefined : Math.max(0, ms);
}

/** fetch that throws an ApiError for failed responses instead of returning them. */
export async function request(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError("Can't reach the server. Is the backend running?", 0);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    throw new ApiError(errorMessage(res.status, body), res.status, {
      code: typeof code === "string" ? code : undefined,
      retryAfterMs: parseRetryAfter(res.headers.get("Retry-After")),
    });
  }
  return res;
}

export function postJson(url: string, body: unknown): Promise<Response> {
  return request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * POST of a form that reports the bytes sent, which fetch can't. Same errors as request.
 * Returns the parsed JSON answer.
 */
export function postFormWithProgress(url: string, form: FormData, onProgress: (sent: number, total: number) => void): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onerror = () => reject(new ApiError("Can't reach the server. Is the backend running?", 0));
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // Not JSON: handled below
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
      const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
      reject(new ApiError(errorMessage(xhr.status, body), xhr.status, {
        code: typeof code === "string" ? code : undefined,
        retryAfterMs: parseRetryAfter(xhr.getResponseHeader("Retry-After")),
      }));
    };
    xhr.send(form);
  });
}
