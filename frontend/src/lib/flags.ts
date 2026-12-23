/** Front-end feature flags. Off unless switched on, so unfinished screens stay hidden. */
const read = (key: string): boolean => {
  try {
    return localStorage.getItem(`flag:${key}`) === "1";
  } catch {
    return false;
  }
};
/** "Split into items" review: VITE_SPLIT_REVIEW=1 at build time, or localStorage "flag:split" = "1". */
export const splitReviewOn = (): boolean => import.meta.env.VITE_SPLIT_REVIEW === "1" || read("split");
