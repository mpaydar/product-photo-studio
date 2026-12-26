import { ApiError } from "../lib/http";

/** The server had too little free memory. Nothing was saved, and the same request can go again. */
export const isLowMemory = (err: unknown): boolean => err instanceof ApiError && err.code === "low_memory";

export const BUSY_NOW = "The app is busy right now. Please try again in a moment.";
