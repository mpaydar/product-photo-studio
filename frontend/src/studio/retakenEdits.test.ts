import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newEditState, readEditState, type EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import { EditSaver, localEdit, RETAKEN, sendUnsent, setSavedEdit, startState, type LocalEdit, type Question } from "./edits";

const server = vi.hoisted(() => ({ getEdit: vi.fn(), putEdit: vi.fn(), presentPicture: vi.fn() }));
vi.mock("./server", () => server);

// Retaken once: picture 2, its cutout 3; the old picture was 0 with cutout 1
const cover = (x: number) => ({ x, y: 0.1, width: 0.2, height: 0.1, color: "#14161a" as const });
const look = (cutout: number | null, more: object = {}): EditState => readEditState({ ...newEditState(cutout), ...more });
const bright = (cutout: number | null, brightness = 0.3) => look(cutout, { adjust: { brightness, contrast: 0 } });
const settle = () => new Promise((r) => setTimeout(r));
const refused = new ApiError("Retaken", 409, { code: "picture_changed" });
let retaken: ReturnType<typeof vi.fn<() => void>>, asked: Question[], problems: string[];
const saver = (picture?: number) => {
  const s = new EditSaver("k", "id", (p) => problems.push(p), picture);
  s.onRetaken = retaken;
  s.onChoice = (q) => asked.push(q);
  return s;
};
const here = (e: LocalEdit) => localStorage.setItem("studio.edit.k", JSON.stringify(e));
const there = (revision: number, state: EditState | null, picture: number | undefined = 2) => server.getEdit.mockResolvedValue({ revision, state, ...(picture !== undefined && { picture }) });

beforeEach(() => {
  problems = [];
  asked = [];
  retaken = vi.fn<() => void>();
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) });
  server.getEdit.mockReset();
  server.putEdit.mockReset().mockResolvedValue(9);
  server.presentPicture.mockReset().mockResolvedValue({ cutouts: [3], cutout: 3 });
});
afterEach(() => vi.unstubAllGlobals());

describe("opening a photo that was retaken on another device", () => {
  it("the editor itself shows the old picture: it starts afresh, and nothing here is touched before", async () => {
    here({ state: bright(1), base: 4, unsent: true, picture: 0 });
    there(5, look(3));
    expect(await saver(0).load()).toEqual({ failed: true, retaken: true });
    expect(retaken).toHaveBeenCalledOnce();
    expect(localEdit("k")).toMatchObject({ picture: 0, unsent: true });
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("then the server's look takes the old one's place, never combined with it, and it's said", async () => {
    for (const unsent of [true, false]) for (const base of [4, 5]) {
      here({ state: look(1, { covers: [cover(0.1)] }), base, unsent, picture: 0 });
      there(5, look(3));
      expect(await saver(2).load()).toEqual({ state: look(3), whole: true, note: RETAKEN, failed: false });
      expect(localEdit("k")).toEqual({ state: look(3), base: 5, unsent: false, picture: 2 });
    }
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("no edit was ever saved, revision 0 on both sides: the start look, and the old copy is gone", async () => {
    here({ state: bright(1), base: 0, unsent: true, picture: 0 });
    there(0, null);
    expect(await saver(2).load()).toEqual({ state: startState(), whole: true, note: RETAKEN, failed: false });
    expect(localEdit("k")).toBeUndefined();
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("no edit there, but a revision (a retake undone): the next save names it, also without a copy here", async () => {
    here({ state: bright(3), base: 4, unsent: false, picture: 2 });
    there(5, null, 0);
    const s = saver(0);
    await s.load();
    expect(localEdit("k")).toEqual({ state: startState(), base: 5, unsent: false, picture: 0 });
    localStorage.removeItem("studio.edit.k");
    server.putEdit.mockImplementation(async (_, __, base) => {
      if (base !== 5) throw new ApiError("Changed", 409, { code: "edit_conflict" });
      return 6;
    });
    const fresh = saver(0);
    await fresh.load();
    fresh.save(bright(1));
    for (let i = 0; i < 4; i++) await settle();
    expect(problems).toEqual([]);
    expect(localEdit("k")).toMatchObject({ state: bright(1), base: 6, unsent: false });
  });
  it("a first change after that carries the new picture's number", async () => {
    here({ state: bright(1), base: 0, unsent: true, picture: 0 });
    there(0, null);
    const s = saver(2);
    await s.load();
    s.save(bright(3));
    await settle();
    expect(server.putEdit).toHaveBeenCalledWith("id", bright(3), 0, 2);
    expect(localEdit("k")).toMatchObject({ picture: 2, unsent: false });
  });
  it("the server can't be reached, but the list knew: the old look never goes over the new photo", async () => {
    server.getEdit.mockRejectedValue(new ApiError("offline", 0));
    here({ state: bright(1), base: 4, unsent: false, picture: 0 });
    expect(await saver(2).load()).toEqual({ failed: true });
    here({ state: bright(3), base: 5, unsent: false, picture: 2 });
    expect(await saver(2).load()).toEqual({ failed: false });
  });
  it("the cutouts can't be asked for: held, not guessed", async () => {
    server.presentPicture.mockRejectedValue(new ApiError("offline", 0));
    here({ state: bright(1), base: 4, unsent: true });
    there(5, look(3));
    expect(await saver(2).load()).toEqual({ failed: true });
    expect(localEdit("k")).toMatchObject({ state: bright(1), unsent: true });
  });
});

describe("a copy from before numbers were kept", () => {
  it("never retaken: it goes on as before and keeps the number from now on", async () => {
    server.presentPicture.mockResolvedValue({ cutouts: [1], cutout: 1 });
    here({ state: bright(1), base: 4, unsent: false });
    there(4, bright(1), 0);
    expect(await saver(0).load()).toEqual({ failed: false });
    expect(localEdit("k")).toMatchObject({ state: bright(1), picture: 0 });
  });
  it("of the present picture and changed on both: combined as ever, with its number", async () => {
    here({ state: look(3, { covers: [cover(0.1)] }), base: 4, unsent: true });
    there(5, look(3, { covers: [cover(0.5)] }));
    const got = await saver(2).load();
    expect(got.state!.covers).toHaveLength(2);
    expect(localEdit("k")).toMatchObject({ picture: 2 });
  });
  it("saved, and nobody can tell: the server's, silently. Unsent with hidden parts: asked, and nothing is sent", async () => {
    here({ state: look(null, { covers: [cover(0.1)] }), base: 4, unsent: false });
    there(5, look(3));
    expect(await saver(2).load()).toMatchObject({ state: look(3), whole: true, note: undefined });
    const mine: LocalEdit = { state: look(null, { covers: [cover(0.1)] }), base: 4, unsent: true };
    here(mine);
    expect((await saver(2).load()).question).toMatchObject({ kind: "versions", there: look(3), revision: 5, picture: 2, readAgain: true, maybeRetaken: true });
    expect(localEdit("k")!.state).toEqual(mine.state);
    expect(server.putEdit).not.toHaveBeenCalled();
    // No edit on the server to choose instead
    there(0, null);
    here({ ...mine, base: 0 });
    expect((await saver(2).load()).question).toMatchObject({ kind: "hiddenParts", state: { covers: [cover(0.1)] }, revision: 0, picture: 2 });
  });
});

describe("saving from a device that doesn't know of the retake", () => {
  it("refused: nothing is sent again, the copy stays with its number, and the editor starts afresh", async () => {
    here({ state: look(1), base: 4, unsent: false, picture: 0 });
    server.putEdit.mockRejectedValue(refused);
    there(5, look(3));
    const s = saver(0);
    s.save(bright(1));
    await settle();
    await settle();
    expect(server.putEdit).toHaveBeenCalledTimes(1);
    expect(server.putEdit.mock.calls[0][3]).toBe(0);
    expect(retaken).toHaveBeenCalledOnce();
    expect(problems).toEqual([]);
    expect(localEdit("k")).toMatchObject({ picture: 0 });
    s.save(bright(1, 0.5)); // As the editor closes
    await settle();
    expect(server.putEdit).toHaveBeenCalledTimes(1);
  });
  it("an old copy never meets the new photo's look after an ordinary conflict", async () => {
    here({ state: look(1, { covers: [cover(0.1)] }), base: 4, unsent: true, picture: 0 });
    server.putEdit.mockRejectedValue(new ApiError("Changed", 409, { code: "edit_conflict" }));
    there(5, look(3));
    await saver(0).send();
    await settle();
    expect(retaken).toHaveBeenCalledOnce();
    expect(server.putEdit).toHaveBeenCalledTimes(1);
  });
  it("sent without an editor: left as it is, so opening the photo still tells", async () => {
    here({ state: bright(1), base: 4, unsent: true, picture: 0 });
    server.putEdit.mockRejectedValue(refused);
    there(5, look(3));
    sendUnsent([{ key: "k", imageId: "id" }]);
    await settle();
    await settle();
    expect(localEdit("k")).toMatchObject({ unsent: true, picture: 0 });
    expect(await saver(2).load()).toMatchObject({ whole: true, note: RETAKEN });
  });
  it("before a retake from here: it stops, and the editor starts afresh", async () => {
    here({ state: bright(1), base: 4, unsent: true, picture: 0 });
    server.putEdit.mockRejectedValue(refused);
    await expect(saver(0).flush()).rejects.toMatchObject({ code: "picture_changed" });
    expect(retaken).toHaveBeenCalledOnce();
  });
  it("another tab went on to the new picture: this one never writes over it", async () => {
    const s = saver(0);
    setSavedEdit("k", look(3), 5, false, 2);
    s.save(bright(1));
    await settle();
    expect(localEdit("k")).toMatchObject({ state: look(3), picture: 2 });
    expect(retaken).toHaveBeenCalledOnce();
    expect(server.putEdit).not.toHaveBeenCalled();
  });
});

describe("damaged before the update", () => {
  const white = { background: { kind: "color", color: "#ffffff" } };
  it("nothing hidden: its look on the new cutout, saved over it, and it's said", async () => {
    there(6, look(1, white));
    // As after any retake: a dragged position goes too
    const moved = look(3, { ...white, subject: { mode: "fit" } });
    expect(await saver(2).load()).toEqual({ state: moved, whole: true, note: RETAKEN, failed: false });
    await settle();
    expect(server.putEdit).toHaveBeenCalledWith("id", moved, 6, 2);
  });
  it("this device's copy fits and hides all of it: used, and saved over the damaged one", async () => {
    here({ state: look(3, { covers: [cover(0.1)] }), base: 5, unsent: false, picture: 2 });
    there(6, look(1, { covers: [cover(0.1)] }));
    expect(await saver(2).load()).toMatchObject({ state: look(3, { covers: [cover(0.1)] }), whole: true, note: undefined });
    await settle();
    expect(server.putEdit.mock.calls[0].slice(2)).toEqual([6, 2]);
  });
  it("the damaged one hides more than this device's copy: both to choose from, the damaged one on the new cutout", async () => {
    here({ state: look(3), base: 5, unsent: false, picture: 2 });
    there(6, look(1, { covers: [cover(0.1)] }));
    expect(await saver(2).load()).toEqual({ failed: true, question: { kind: "versions", here: look(3), there: look(3, { covers: [cover(0.1)] }), revision: 6, picture: 2, readAgain: true } });
    expect(localEdit("k")).toMatchObject({ state: look(3), open: { here: look(3), there: look(3, { covers: [cover(0.1)] }) } });
    expect(server.putEdit).not.toHaveBeenCalled();
  });

  const ask = async () => {
    there(6, look(1, { covers: [cover(0.1)], brush: [{ mode: "erase", size: 0.05, points: [0.1, 0.1, 0.2, 0.2] }] }));
    const s = saver(2);
    const { question, failed } = await s.load();
    expect(failed).toBe(true);
    expect(question).toMatchObject({ kind: "hiddenParts", state: { source: { cutoutRevision: 3 }, covers: [cover(0.1)] }, revision: 6, picture: 2 });
    expect(server.putEdit).not.toHaveBeenCalled();
    return { s, question: question as Extract<Question, { kind: "hiddenParts" }> };
  };
  it("hidden parts, no copy: asked. Kept: saved as shown, on the new cutout", async () => {
    const { s, question } = await ask();
    expect(await s.keep(question, question.state)).toEqual({ state: question.state });
    await settle();
    expect(server.putEdit).toHaveBeenCalledWith("id", question.state, 6, 2);
  });
  it("removed: no covers, and never a lower version, which the server would refuse", async () => {
    const { onlyLook } = await import("./samePicture");
    const { s, question } = await ask();
    await s.keep(question, onlyLook(question.state));
    await settle();
    const [, sent, base, picture] = server.putEdit.mock.calls[0];
    expect(sent).toMatchObject({ version: 2, covers: [], brush: [], source: { removeBackground: true, cutoutRevision: 3 } });
    expect([base, picture]).toEqual([6, 2]);
  });
  it("changed or retaken again before the answer: nothing is saved, it's looked at afresh", async () => {
    const first = await ask();
    there(7, look(3));
    expect(await first.s.keep(first.question, first.question.state)).toEqual({ reload: true });
    const second = await ask();
    there(8, look(9), 8);
    expect(await second.s.keep(second.question, second.question.state)).toEqual({ reload: true });
    expect(retaken).toHaveBeenCalledOnce();
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
  });
});

describe("a copy from before numbers were kept, sent without opening the photo", () => {
  const old: LocalEdit = { state: look(1, { covers: [cover(0.1)] }), base: 0, unsent: true };
  const sendIt = async () => {
    sendUnsent([{ key: "k", imageId: "id" }]);
    for (let i = 0; i < 5; i++) await settle();
  };
  it("of the old picture: never sent, though the server would take it at revision 0", async () => {
    here(old);
    there(0, null);
    await sendIt();
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(localEdit("k")).toEqual(old);
  });
  it("before a retake from here: refused too", async () => {
    here(old);
    there(0, null);
    await expect(saver().flush()).rejects.toMatchObject({ code: "picture_changed" });
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("of the present picture: sent with its number, a step made meanwhile kept", async () => {
    here({ ...old, state: bright(3) });
    there(0, null);
    await sendIt();
    expect(server.putEdit.mock.calls).toEqual([["id", bright(3), 0, 2]]);
    expect(localEdit("k")).toMatchObject({ picture: 2, unsent: false });
  });
  it("an older server: sent as before", async () => {
    here(old);
    server.getEdit.mockResolvedValue({ revision: 0, state: null });
    await sendIt();
    expect(server.putEdit.mock.calls).toEqual([["id", old.state, 0]]);
  });
});

it("a question that came without a number: retaken before the answer, nothing is saved", async () => {
  here({ state: look(3), base: 5, unsent: false, picture: 2 });
  there(5, look(3));
  const s = saver(2);
  await s.load();
  there(5, look(9), 8);
  expect(await s.keep({ kind: "versions", here: bright(3), there: look(3) }, bright(3))).toEqual({ reload: true });
  await settle();
  expect(server.putEdit).not.toHaveBeenCalled();
});

describe("retaken around the answer to \"which one\"", () => {
  const ask = async () => {
    here({ state: look(null, { covers: [cover(0.1)] }), base: 4, unsent: true, picture: 2 });
    there(5, look(null, { background: { kind: "color", color: "#ff0000" } }));
    const s = saver(2);
    const question = (await s.load()).question ?? { kind: "versions" as const, here: look(null, { covers: [cover(0.1)] }), there: look(null), picture: 2, revision: 5 };
    server.putEdit.mockClear();
    return { s, question: question as Extract<Question, { kind: "versions" }> };
  };
  it("before it, and no edit on the new photo: hidden parts of the old one are never kept", async () => {
    const { s, question } = await ask();
    there(0, null, 8);
    expect(await s.keep(question, question.here)).toEqual({ reload: true });
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
    expect(retaken).toHaveBeenCalledOnce();
    expect(await saver(8).load()).toEqual({ state: startState(), whole: true, note: RETAKEN, failed: false });
  });
  it("between the read and the save: refused, and not asked again", async () => {
    const { s, question } = await ask();
    server.putEdit.mockImplementation(async () => {
      there(0, null, 8);
      throw refused;
    });
    await s.keep(question, question.here);
    for (let i = 0; i < 4; i++) await settle();
    expect(server.putEdit.mock.calls.every((c) => c[3] === 2)).toBe(true);
    expect(retaken).toHaveBeenCalledOnce();
    expect(asked).toEqual([]);
    expect(await saver(8).load()).toMatchObject({ whole: true, note: RETAKEN });
  });
  it("and undone again: the picture is the one looked at, so it's kept", async () => {
    const { s, question } = await ask();
    there(7, question.there, 2);
    expect(await s.keep(question, question.here)).toEqual({ state: question.here });
    await settle();
    expect(server.putEdit.mock.calls[0].slice(2)).toEqual([7, 2]);
  });
});

describe("asked about a copy without a number (Arshia's review)", () => {
  // A retake undone: picture 0 with cutout 1 again; the copy still draws the retake's 3
  const old: LocalEdit = { state: look(3, { covers: [cover(0.1)] }), base: 4, unsent: true };
  const ask = async (copy = old, theirs = look(1), picture = 0) => {
    server.presentPicture.mockResolvedValue(picture ? { cutouts: [3], cutout: 3 } : { cutouts: [1], cutout: 1 });
    server.putEdit.mockClear();
    here(copy);
    there(5, theirs, picture);
    const s = saver(picture), { question } = await s.load();
    expect(question).toMatchObject({ kind: "versions", maybeRetaken: true, readAgain: true });
    return { s, question: question as Extract<Question, { kind: "versions" }> };
  };
  it("either answer is saved at once, with the present cutout and number, and not asked again", async () => {
    for (const which of ["here", "there"] as const) {
      const { s, question } = await ask();
      s.hold(question.here, question.there); // As the editor does when it asks
      expect(await s.keep(question, question[which])).toEqual({ state: question[which] });
      await settle();
      expect(localEdit("k")).toMatchObject({ picture: 0, state: { source: { cutoutRevision: 1 } } });
      expect(localEdit("k")!.open).toBeUndefined();
      for (const [, sent, , picture] of server.putEdit.mock.calls) expect([sent.source.cutoutRevision, picture]).toEqual([1, 0]);
      expect(server.putEdit).toHaveBeenCalledTimes(1);
    }
  });
  it("the same with a damaged edit on the server and a copy that names no cutout", async () => {
    const { s, question } = await ask({ state: look(null, { covers: [cover(0.1)] }), base: 4, unsent: true }, look(1, { covers: [cover(0.5)] }), 2);
    expect(question.there.source.cutoutRevision).toBe(3);
    s.hold(question.here, question.there);
    expect(await s.keep(question, question.there)).toEqual({ state: question.there });
    await settle();
    expect(server.putEdit.mock.calls.map(([, sent, base, picture]) => [sent.source.cutoutRevision, base, picture])).toEqual([[3, 5, 2]]);
  });
  it("a part hidden while it's open survives leaving, and the seller is still told to check", async () => {
    const { s, question } = await ask();
    s.hold(question.here, question.there);
    s.hold({ ...question.here, covers: [cover(0.1), cover(0.6)] });
    const again = (await saver(0).load()).question as typeof question;
    expect(again).toMatchObject({ kind: "versions", there: look(1), maybeRetaken: true, readAgain: true, picture: 0 });
    expect(again.here.covers).toHaveLength(2);
    // Saved once more on the other device meanwhile: asked about the newest, never combined in silence
    there(6, look(1, { covers: [cover(0.3)] }), 0);
    const third = (await saver(0).load()).question as typeof question;
    expect(third).toMatchObject({ kind: "versions", revision: 6, maybeRetaken: true });
    expect([third.here.covers!.length, third.there.covers!.length]).toEqual([2, 1]);
  });
  it("nothing goes out before the answer: not from Home, not before a retake", async () => {
    await ask();
    sendUnsent([{ key: "k", imageId: "id" }]);
    await settle();
    await expect(saver(0).flush()).rejects.toMatchObject({ code: "edit_conflict" });
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("met on saving: asked the same way", async () => {
    server.presentPicture.mockResolvedValue({ cutouts: [1], cutout: 1 });
    here(old);
    there(5, look(1), 0);
    const s = saver(0);
    await s.send();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ here: { source: { cutoutRevision: 1 } }, maybeRetaken: true });
    expect(await s.keep(asked[0], (asked[0] as { here: EditState }).here)).not.toHaveProperty("again");
    await settle();
    expect(server.putEdit.mock.calls.map(([, sent, , picture]) => [sent.source.cutoutRevision, picture])).toEqual([[1, 0]]);
  });
  it("hidden parts to check: one hidden while it's open survives leaving too; void once another device saved a good edit", async () => {
    there(6, look(1, { covers: [cover(0.1)] }));
    const s = saver(2), { question } = await s.load();
    expect(question!.kind).toBe("hiddenParts");
    s.hold(look(3, { covers: [cover(0.1), cover(0.6)] }));
    expect((await saver(2).load()).question).toMatchObject({ kind: "hiddenParts", state: { covers: [cover(0.1), cover(0.6)] }, revision: 6, picture: 2 });
    expect(server.putEdit).not.toHaveBeenCalled();
    there(7, look(3, { covers: [cover(0.8)] }));
    expect((await saver(2).load()).question).toMatchObject({ kind: "versions", there: { covers: [cover(0.8)] }, revision: 7, readAgain: true });
  });
});

describe("a new photo without a cutout", () => {
  const damaged = look(1, { covers: [cover(0.1)] });
  it("being made: waits. Never made (its background was kept, or it failed): asked and savable without one", async () => {
    server.presentPicture.mockResolvedValue({ cutouts: [], cutout: undefined, coming: true });
    there(6, damaged);
    expect(await saver(2).load()).toEqual({ failed: true, waiting: true });
    server.presentPicture.mockResolvedValue({ cutouts: [], cutout: undefined, coming: false });
    const s = saver(2), { question } = await s.load();
    expect(question).toMatchObject({ kind: "hiddenParts", state: { source: { cutoutRevision: null }, covers: [cover(0.1)] } });
    await s.keep(question!, (question as { state: EditState }).state);
    await settle();
    expect(server.putEdit.mock.calls.map(([, sent, base, picture]) => [sent.source.cutoutRevision, base, picture])).toEqual([[null, 6, 2]]);
  });
  it("nothing hidden: its look is saved at once, as after any retake; the cutout comes in later", async () => {
    server.presentPicture.mockResolvedValue({ cutouts: [], cutout: undefined, coming: true });
    there(6, look(1));
    expect(await saver(2).load()).toMatchObject({ state: { source: { cutoutRevision: null } }, whole: true, note: RETAKEN });
    await settle();
    expect(server.putEdit.mock.calls.map(([, sent, base, picture]) => [sent.source.cutoutRevision, base, picture])).toEqual([[null, 6, 2]]);
  });
});

describe("the question left unanswered, and the page closed", () => {
  const mine = look(3, { covers: [cover(0.1)] }), other = look(4);
  const left = async (copy: LocalEdit = { state: mine, base: 4, unsent: true, picture: 2 }, shown = mine) => {
    here(copy);
    // 3 and 4 are of picture 2, 9 of picture 8
    server.presentPicture.mockImplementation(async () => ((await server.getEdit()).picture === 8 ? { cutouts: [9], cutout: 9 } : { cutouts: [3, 4], cutout: 3 }));
    const s = saver(2);
    s.hold(shown, other);
    expect(localEdit("k")!.open).toEqual({ here: shown, there: other, picture: 2 });
  };
  it("retaken on another device meanwhile: the question goes, the new photo shows, and it's said", async () => {
    for (const [revision, state] of [[0, null], [5, look(9)]] as const) {
      await left();
      there(revision, state, 8);
      expect(await saver(8).load()).toEqual({ state: state ?? startState(), whole: true, note: RETAKEN, failed: false });
      expect(localEdit("k")?.open).toBeUndefined();
    }
    await settle();
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("the same, seen first by the editor that still shows the old photo", async () => {
    await left();
    there(5, look(9), 8);
    expect(await saver(2).load()).toEqual({ failed: true, retaken: true });
    expect(retaken).toHaveBeenCalledOnce();
  });
  it("another tab has the new photo already: its look stays, only the question goes", async () => {
    await left({ state: look(9), base: 6, unsent: false, picture: 8 });
    there(6, look(9), 8);
    // hold() keeps the number of the picture this screen showed
    expect(await saver(8).load()).toEqual({ state: look(9), whole: true, note: RETAKEN, failed: false });
    expect(localEdit("k")).toEqual({ state: look(9), base: 6, unsent: false, picture: 8 });
  });
  it("not retaken: asked again, with the number", async () => {
    await left({ state: other, base: 5, unsent: false, picture: 2 });
    there(5, other);
    expect((await saver(2).load()).question).toMatchObject({ kind: "versions", here: mine, there: other, picture: 2 });
  });
  it("retaken and undone again: the same picture, so it's still asked", async () => {
    await left({ state: other, base: 5, unsent: false, picture: 2 });
    there(7, other);
    expect((await saver(2).load()).question).toMatchObject({ here: mine, there: other, picture: 2, revision: 7 });
  });
  it("this version was sent, and the other device saved again: asked on the same picture, void on another", async () => {
    await left({ state: mine, base: 5, unsent: false, picture: 2 });
    there(6, look(4, { covers: [cover(0.7)] }));
    expect((await saver(2).load()).question).toMatchObject({ kind: "versions", here: mine, there: other, picture: 2 });
    await left({ state: mine, base: 5, unsent: false, picture: 2 });
    there(6, look(9), 8);
    expect(await saver(8).load()).toMatchObject({ state: look(9), whole: true, note: RETAKEN });
    // No edit there any more: nothing to choose from but what was shown
    here({ state: mine, base: 5, unsent: false, picture: 2, open: { here: mine, picture: 2 } });
    there(6, null);
    expect((await saver(2).load()).question).toBeUndefined();
    expect(localEdit("k")).toMatchObject({ state: mine });
    expect(localEdit("k")!.open).toBeUndefined();
  });
  it("this screen's version fits, the other tab's copy doesn't: it isn't lost with that copy", async () => {
    await left({ state: look(1), base: 4, unsent: true });
    there(5, other);
    expect((await saver(2).load()).question).toMatchObject({ kind: "versions", here: mine, there: other, revision: 5 });
    expect(localEdit("k")).toMatchObject({ state: other, open: { here: mine } });
    expect(server.putEdit).not.toHaveBeenCalled();
  });
  it("asked while the server didn't number pictures: its cutout tells, or the seller is told to check", async () => {
    here({ state: other, base: 5, unsent: false, picture: 2, open: { here: look(1, { covers: [cover(0.1)] }) } });
    there(5, other);
    expect(await saver(2).load()).toMatchObject({ whole: true, note: RETAKEN, state: other });
    here({ state: other, base: 5, unsent: false, picture: 2, open: { here: mine } });
    expect((await saver(2).load()).question).toMatchObject({ here: mine, there: other, maybeRetaken: true, readAgain: true });
  });
});

it("offline, a photo that was retaken at some time and a copy nobody can place: held", async () => {
  server.getEdit.mockRejectedValue(new ApiError("offline", 0));
  here({ state: look(null, { covers: [cover(0.1)] }), base: 4, unsent: false });
  expect(await saver(2).load()).toEqual({ failed: true });
  // Never retaken as far as the list knows: opens as before, and is asked about before anything is sent
  expect(await saver(0).load()).toEqual({ failed: false });
});

it("an older server gives no number: opened, saved and combined as before", async () => {
  here({ state: bright(1), base: 4, unsent: true });
  there(4, look(1), undefined);
  server.getEdit.mockResolvedValue({ revision: 4, state: look(1) });
  const s = saver(undefined);
  expect(await s.load()).toEqual({ failed: false });
  await settle();
  expect(server.putEdit.mock.calls[0]).toEqual(["id", bright(1), 4]);
  expect(server.presentPicture).not.toHaveBeenCalled();
});
