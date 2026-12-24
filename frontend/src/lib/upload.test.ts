import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { postFormWithProgress, STALL_MS } from "./http";

class FakeXhr {
  static last: FakeXhr;
  upload: { onprogress?: (e: object) => void; onload?: () => void } = {};
  onabort?: () => void;
  onload?: () => void;
  status = 200;
  responseText = '{"ok":true}';
  open() {}
  send() { FakeXhr.last = this; }
  abort() { this.onabort?.(); }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  vi.stubGlobal("fetch", vi.fn(async () => ({ status: 200 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const progress = (loaded: number) => FakeXhr.last.upload.onprogress!({ lengthComputable: true, loaded, total: 100 });

it("gives up an upload that stops moving, as a lost connection", async () => {
  const sent = expect(postFormWithProgress("/u", new FormData(), () => {})).rejects.toMatchObject({ status: 0 });
  await vi.advanceTimersByTimeAsync(STALL_MS);
  await sent;
});

it("lets a slow upload take its time while bytes move", async () => {
  const sent = postFormWithProgress("/u", new FormData(), () => {});
  for (let i = 1; i <= 5; i++) {
    await vi.advanceTimersByTimeAsync(STALL_MS - 1);
    progress(i * 20);
  }
  FakeXhr.last.upload.onload!();
  await vi.advanceTimersByTimeAsync(STALL_MS + 1);
  FakeXhr.last.onload!();
  expect(await sent).toEqual({ ok: true });
});
