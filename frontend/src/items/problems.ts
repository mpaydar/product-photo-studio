import { ApiError } from "../lib/http";

/** What went wrong on the Items screens, in the seller's words. */

const noAnswer = (err: unknown) => err instanceof ApiError && [0, 502, 504].includes(err.status);

/** The server's own reason when it gave one, else the connection. */
export const whyNot = (err: unknown): string => (noAnswer(err) || !(err instanceof Error) ? "Check your connection." : err.message);

/** The same photo may work later: no answer, or a busy or failing server. A refused file never will. */
export const canSendAgain = (err: unknown): boolean => err instanceof ApiError && (noAnswer(err) || err.status >= 500 || err.status === 408 || err.status === 429);

/** Only the server's own "not found" means the item is gone; a dropped connection doesn't. */
export const isGone = (err: unknown): boolean => err instanceof ApiError && err.status === 404;
