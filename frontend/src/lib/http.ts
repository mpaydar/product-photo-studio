export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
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
    throw new ApiError(errorMessage(res.status, body), res.status);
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
