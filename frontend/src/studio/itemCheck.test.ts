import { beforeEach, expect, it, vi } from "vitest";

const server = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", server);
  server.mockReset();
  vi.resetModules();
});
const answers = (item_check: string) => server.mockResolvedValueOnce(new Response(JSON.stringify({ item_check })));

it("asks only when the server says pending, and never without the field", async () => {
  const { checkOf } = await import("./itemCheck");
  expect(checkOf("a", "pending")).toBe("pending");
  expect(checkOf("a", "legacy")).toBe("legacy");
  expect(checkOf("a", undefined)).toBeUndefined();
});
it("an answer holds at once, also when the server can't be told", async () => {
  const { answerCheck, checkOf, forgetAnswer } = await import("./itemCheck");
  const keep = vi.fn();
  server.mockRejectedValueOnce(new TypeError("offline"));
  const told = answerCheck("a", "yes", keep);
  expect(keep).toHaveBeenCalledWith("yes");
  await told;
  expect(checkOf("a", "pending")).toBe("yes"); // An older list from the server doesn't bring it back
  forgetAnswer("a"); // A retake does
  expect(checkOf("a", "pending")).toBe("pending");
});
it("keeps what the server kept, and an implied answer never replaces an explicit one", async () => {
  const { answerCheck, checkOf } = await import("./itemCheck");
  const keep = vi.fn();
  answers("no_tapped"); // Answered on another device
  await answerCheck("a", "implied", keep);
  expect(keep).toHaveBeenLastCalledWith("no_tapped");
  await answerCheck("a", "implied", keep);
  expect(server).toHaveBeenCalledTimes(1);
  expect(checkOf("a", "pending")).toBe("no_tapped");
});
it("a retake while the answer is on its way: the late reply doesn't answer the new photo", async () => {
  const { answerCheck, checkOf, forgetAnswer } = await import("./itemCheck");
  const keep = vi.fn();
  answers("yes");
  const told = answerCheck("a", "yes", keep);
  forgetAnswer("a");
  await told;
  expect(keep).toHaveBeenCalledTimes(1);
  expect(checkOf("a", "pending")).toBe("pending");
});
