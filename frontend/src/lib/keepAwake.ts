/**
 * Keeps the screen on while a long job runs, where the browser allows it, so a phone doesn't sleep in the middle
 * of a big Save all. The lock goes when the page is hidden; it is asked for again when the page comes back.
 * Answers the function that lets the screen sleep again. Never a problem when it can't be had.
 */
export async function keepAwake(): Promise<() => void> {
  type Lock = { release: () => Promise<void> };
  const wake = (navigator as { wakeLock?: { request: (type: "screen") => Promise<Lock> } }).wakeLock;
  if (!wake) return () => undefined;
  let lock: Lock | undefined;
  let done = false;
  const ask = async () => {
    try {
      const got = await wake.request("screen");
      if (done) void got.release().catch(() => undefined);
      else lock = got;
    } catch {
      // Refused (battery saver, or the page isn't visible): the job goes on all the same
    }
  };
  const back = () => {
    if (document.visibilityState === "visible" && !done) void ask();
  };
  document.addEventListener("visibilitychange", back);
  await ask();
  return () => {
    done = true;
    document.removeEventListener("visibilitychange", back);
    void lock?.release().catch(() => undefined);
    lock = undefined;
  };
}
