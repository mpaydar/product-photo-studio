import { useEffect, useRef, useState } from "react";
import { canSaveToFolder, FolderError, forgetFolder, mayWrite, newProgress, pickFolder, savedFolder, writeItems, type FolderHandle } from "../lib/folderSave";
import { findDrafts, leftOutNote, PART_SIZE, partsLine, phoneExtraNote } from "./saveAll";
import { checkingLine, coveredPart, saveCheckingLabel, uncheckedLine } from "./saveAllCovers";
import { reading, readText } from "./textRead";
import { getListing } from "../listing/listings";
import { download, extraNote, type LatePlan, hasDraft, localDraft, partsOf, partZipName, prepareSaveAll, sharesFiles, zipOf, type SaveAllPart, type SaveAllResult, type SaveAllTarget } from "./saveAllRun";
import { keepAwake } from "../lib/keepAwake";
import { EbayHowTo, howToSeen } from "./EbayHowTo";
import type { StudioPhoto } from "./photos";
import { Button, Chip } from "./ui";

type Problem = { text: string; retry?: "pick" | "again" };
/** After a save: photos still being checked for serial numbers (not saved), and ones that couldn't be checked. */
type Checks = {
  checking: StudioPhoto[]; unchecked: string[]; to: SaveAllTarget; via: "files" | "folder"; all?: boolean;
  /** Where the first Save all placed them, and (in a folder) the item folders as written on disk. */
  late: LatePlan; dirs?: Map<string, string>;
};
type Late = { plan: LatePlan; dirs?: Map<string, string> };

// Which couldn't-be-checked photos Show has opened, so the next Show steps on (kept while the app is open)
const shownUnchecked = new Set<string>();

/** "Saved 8 photos · Serial numbers covered on 2", only when Save all added covers. */
const savedLine = (result: SaveAllResult) => {
  const part = coveredPart(result.covered);
  const count = result.files.length + result.extra.length;
  return part ? `Saved ${count} photo${count === 1 ? "" : "s"} \u00b7 ${part}` : undefined;
};
type Step =
  | { kind: "idle"; note?: string; problem?: Problem; saved?: string; checks?: Checks; inFolder?: boolean }
  | { kind: "preparing"; done: number; total: number }
  | { kind: "writing"; total: number }
  | { kind: "share"; result: SaveAllResult; to: SaveAllTarget; photos: StudioPhoto[] }
  | Parts;

/** A big Save all, in parts of PART_SIZE photos: the parts saved, the one being made, the one waiting for a tap. */
type Parts = { kind: "parts"; total: number; saved: number; savedPhotos: number; done: number; of: number; ready?: { part: SaveAllPart; share: boolean } };


/** "Dell Latitude 7490 – 2 more photos.zip": the late ones, after the first ZIP. */
const moreZipName = (result: SaveAllResult) => {
  const count = result.files.length + result.extra.length;
  const more = `${count} more photo${count === 1 ? "" : "s"}`;
  return result.items.length === 1 ? `${result.items[0].label} \u2013 ${more}.zip` : `${more}.zip`;
};

const idle0 = (step: Step) => (step.kind === "idle" ? step : undefined);

/** After a ZIP: where it went and how to open it, by system. Never a word about other browsers. */
function zipNote(): string {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return "Saved to Downloads. Right-click the ZIP and choose Extract All, so eBay can see the photos.";
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua)) return "Saved to Downloads. Safari usually opens the ZIP for you. If not, double-click it.";
  return "Saved to Downloads. Double-click the ZIP to open it.";
}

const TARGETS: { id: SaveAllTarget; label: string }[] = [{ id: "ebay", label: "eBay" }, { id: "facebook", label: "Facebook" }];

/**
 * Home's bar in select mode: Save all, Delete and Make a collage. Phones share the photos themselves. On a
 * computer, Chrome and Edge save straight into a folder picked once, one folder per item; other browsers get
 * a ZIP. Built in this browser from what the app has.
 */
export function SaveAllBar({ chosen, collage, onDelete, onHeight }: {
  chosen: StudioPhoto[];
  collage?: { label: string; onClick: () => void };
  onDelete: () => void;
  /** The bar's height, so the page can leave room for it below the photos. */
  onHeight: (height: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const observer = new ResizeObserver(() => onHeight(element.offsetHeight));
    observer.observe(element);
    return () => {
      observer.disconnect();
      onHeight(0);
    };
  }, [onHeight]);
  // Drafts kept here, or on the server (after a reload, or made on another device): asked once per photo
  const [served, setServed] = useState<Set<string>>(new Set());
  const chosenKeys = chosen.map((p) => `${p.key}:${p.imageId ?? ""}`).join(",");
  useEffect(() => {
    let current = true;
    void findDrafts(chosen, localDraft, (id) => getListing(id)).then((found) => current && setServed(found));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosenKeys]);
  const drafts = chosen.some((p) => hasDraft(p) || served.has(p.key));
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [withText, setWithText] = useState(true);
  const [target, setTarget] = useState<SaveAllTarget>("ebay");
  const phone = useRef(window.matchMedia("(pointer: coarse)").matches).current;
  const folders = useRef(canSaveToFolder()).current;
  const [folder, setFolder] = useState<FolderHandle>();
  useEffect(() => {
    if (folders) void savedFolder().then(setFolder);
  }, [folders]);
  const [howTo, setHowTo] = useState(false);
  // The how-to names the seller's own first folder
  const [firstFolder, setFirstFolder] = useState<string>();
  const stop = useRef<AbortController>(undefined);
  useEffect(() => () => stop.current?.abort(), []);
  // What the last try already wrote, so Try again skips it
  const written = useRef({ key: "", done: newProgress() });

  const prepare = async (to: SaveAllTarget, photos: StudioPhoto[], via: Checks["via"], late?: Late) => {
    const controller = new AbortController();
    stop.current = controller;
    const result = await prepareSaveAll(photos, {
      target: to,
      withText: withText && drafts && !phone,
      signal: controller.signal,
      onProgress: (done, total) => setStep({ kind: "preparing", done, total }),
      late: late?.plan,
    });
    if (result.files.length === 0) {
      if (result.checking.length && !result.leftOut) setStep({ kind: "idle", checks: { ...checksOf(result, photos, to, via, late?.dirs)!, all: true } });
      else setStep({ kind: "idle", note: "These photos are still processing. Try again in a moment." });
      return undefined;
    }
    return result;
  };
  const checksOf = (result: SaveAllResult, photos: StudioPhoto[], to: SaveAllTarget, via: Checks["via"], dirs?: Map<string, string>): Checks | undefined =>
    result.checking.length || result.unchecked.length
      ? { checking: photos.filter((p) => result.checking.includes(p.key)), unchecked: result.unchecked, to, via, late: result.late, dirs }
      : undefined;
  const failed = (err: unknown) =>
    setStep({ kind: "idle", note: err instanceof DOMException && err.name === "AbortError" ? undefined : "Couldn't prepare the photos. Please try again." });

  /** Phones: share sheet, else a ZIP. Computers without folder saving: a ZIP. */
  const saveFiles = async (to: SaveAllTarget, photos = chosen, late?: Late) => {
    if (!late && partsOf(photos, PART_SIZE) > 1) return saveInParts(to, photos);
    try {
      const result = await prepare(to, photos, "files", late);
      if (!result) return;
      // Sharing needs a fresh tap, so the phone asks once more when the files are ready
      if (sharesFiles(result.files)) return setStep({ kind: "share", result, to, photos });
      // The late ones: a second small ZIP, with the same listing numbers inside
      download(await zipOf(result, late ? moreZipName(result) : undefined));
      setStep({ kind: "idle", saved: savedLine(result), checks: checksOf(result, photos, to, "files"), note: [leftOutNote(result.leftOut, true), extraNote(result, to), phone ? undefined : zipNote()].filter(Boolean).join(" ") });
    } catch (err) {
      failed(err);
    }
  };

  // The tap that saves the part waiting
  const deliver = useRef<() => void>(undefined);
  /**
   * Many photos: saved in parts, each as soon as it's made while the next is made, so the first photos are saved
   * within a minute and what's saved stays saved if the page is left. The screen is kept on meanwhile.
   */
  const saveInParts = async (to: SaveAllTarget, photos: StudioPhoto[]) => {
    const controller = new AbortController();
    stop.current = controller;
    const total = partsOf(photos, PART_SIZE);
    let saved = 0;
    let savedPhotos = 0;
    let shared = false;
    let progress = { done: 0, of: photos.length };
    const show = (ready?: Parts["ready"]) => setStep({ kind: "parts", total, saved, savedPhotos, ...progress, ready });
    show();
    const awake = await keepAwake();
    // A tap on "Save part 2": the browser lets a page download or share once per tap
    const tap = (ready: NonNullable<Parts["ready"]>) => new Promise<void>((resolve, reject) => {
      if (controller.signal.aborted) return reject(new DOMException("Cancelled", "AbortError"));
      deliver.current = resolve;
      controller.signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
      show(ready);
    });
    try {
      const result = await prepareSaveAll(photos, {
        target: to,
        withText: withText && drafts && !phone,
        signal: controller.signal,
        onProgress: (done, of) => {
          progress = { done, of };
          setStep((s) => (s.kind === "parts" ? { ...s, done, of } : s));
        },
        parts: {
          size: PART_SIZE,
          onPart: async (part) => {
            if (part.files.length + part.extra.length === 0) return;
            const share = sharesFiles(part.files);
            if (share) {
              shared = true;
              for (;;) {
                await tap({ part, share });
                deliver.current = undefined;
                try {
                  await navigator.share({ files: part.files });
                  savedPhotos += part.files.length;
                  break;
                } catch (err) {
                  // Closed: the same part waits for another tap. Anything else: this part as a ZIP
                  if (err instanceof DOMException && err.name === "AbortError") continue;
                  download(await zipOf(part, partZipName(part), { folders: true }));
                  savedPhotos += part.files.length + part.extra.length;
                  break;
                }
              }
            } else {
              const zip = await zipOf(part, partZipName(part), { folders: true });
              // The first ZIP downloads by itself; each after waits for a tap, so the browser never blocks a run of downloads
              if (part.index > 1 || saved > 0) {
                await tap({ part, share });
                deliver.current = undefined;
              }
              download(zip);
              savedPhotos += part.files.length + part.extra.length;
            }
            saved = part.index;
            show();
          },
        },
      });
      const part = coveredPart(result.covered);
      const line = `All ${total} parts saved \u00b7 ${savedPhotos} photo${savedPhotos === 1 ? "" : "s"}${part ? ` \u00b7 ${part}` : ""}`;
      const notes = shared
        ? [leftOutNote(result.leftOut, false), phoneExtraNote(result, to)]
        : [leftOutNote(result.leftOut, true), extraNote(result, to), phone ? undefined : zipNote()];
      setStep({ kind: "idle", saved: line, checks: checksOf(result, photos, to, "files"), note: notes.filter(Boolean).join(shared ? "\n" : " ") || undefined });
    } catch (err) {
      const cancelled = err instanceof DOMException && err.name === "AbortError";
      const kept = saved > 0 ? `${saved === 1 ? "Part 1" : `Parts 1 to ${saved}`} of ${total} saved (${savedPhotos} photos).` : undefined;
      setStep({ kind: "idle", note: cancelled ? (kept ? `${kept} The rest weren't saved.` : undefined)
        : `${kept ? `${kept} ` : ""}Couldn't prepare the ${kept ? "rest of the " : ""}photos. Please try again.` });
    } finally {
      deliver.current = undefined;
      awake();
    }
  };

  /** Chrome and Edge: the folder first, on this tap (the picker and Chrome's prompt need it), then the photos. */
  const saveToFolder = async (choose: boolean, photos = chosen, late?: Late) => {
    let to = choose ? undefined : folder;
    try {
      if (!to) {
        to = await pickFolder();
        // Cancelled: nothing saved, nothing downloaded, nothing said (an earlier message goes too)
        if (!to) return setStep({ kind: "idle" });
        setFolder(to);
        written.current = { key: "", done: newProgress() };
      }
      if (!(await mayWrite(to))) {
        return setStep({ kind: "idle", problem: { text: "Chrome didn't allow saving to that folder. Pick another folder, or download a ZIP instead.", retry: "pick" } });
      }
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      // The remembered folder was moved or deleted: forgotten, and the seller picks again
      if (name === "NotFoundError" && to && to === folder) {
        await forgetFolder();
        setFolder(undefined);
        return setStep({ kind: "idle", problem: { text: `We can't find \u201c${to.name}\u201d any more. Pick a folder.`, retry: "pick" } });
      }
      if (name === "NotAllowedError" || name === "SecurityError") {
        return setStep({ kind: "idle", problem: { text: "Chrome didn't allow saving to that folder. Pick another folder, or download a ZIP instead.", retry: "pick" } });
      }
      // Chrome refuses system folders (the picker says so itself); anything else lands here too
      return setStep({ kind: "idle", problem: { text: "Pick a folder inside Documents or Desktop, like \u201ceBay photos\u201d.", retry: "pick" } });
    }
    let result: SaveAllResult | undefined;
    try {
      result = await prepare(target, photos, "folder", late);
    } catch (err) {
      return failed(err);
    }
    if (!result) return;
    // A new selection or target starts afresh; the same one again skips what is already saved
    const key = `${target}:${photos.map((p) => p.key).join(",")}`;
    if (written.current.key !== key) written.current = { key, done: newProgress() };
    // The late ones go into their item's folder as written the first time (no "-2"), if it's the same folder
    if (late?.dirs && to === folder) for (const [planned, onDisk] of late.dirs) if (!written.current.done.dirs.has(planned)) written.current.done.dirs.set(planned, onDisk);
    setStep({ kind: "writing", total: result.files.length + result.extra.length });
    try {
      await writeItems(to, result.items, written.current.done);
      const where = result.items.length === 1 ? result.items[0].label : `${result.items.length} item folders`;
      const part = coveredPart(result.covered);
      const count = result.files.length + result.extra.length;
      const line = late ? `Added ${count} photo${count === 1 ? "" : "s"} to ${where}` : `Saved to ${to.name} \u203a ${where}`;
      const dirs = new Map([...(late?.dirs ?? []), ...written.current.done.dirs]);
      setStep({ kind: "idle", inFolder: true, saved: `${line}${part ? ` \u00b7 ${part}` : ""}`, checks: checksOf(result, photos, target, "folder", dirs), note: [leftOutNote(result.leftOut, false), extraNote(result, target)].filter(Boolean).join(" ") || undefined });
      // As written: a second save of the item is "01-laptop-2"
      setFirstFolder(written.current.done.dirs.get(result.items[0]?.folder) ?? result.items[0]?.folder);
      written.current = { key: "", done: newProgress() };
      // The four steps for eBay, once, after the first folder save
      if (!howToSeen()) setHowTo(true);
    } catch (err) {
      if (err instanceof FolderError && err.problem === "gone") {
        await forgetFolder();
        setFolder(undefined);
        setStep({ kind: "idle", problem: { text: `We can't find \u201c${to.name}\u201d any more. Pick a folder.`, retry: "pick" } });
      } else if (err instanceof FolderError && err.problem === "refused") {
        setStep({ kind: "idle", problem: { text: "Chrome didn't allow saving to that folder. Pick another folder, or download a ZIP instead.", retry: "pick" } });
      } else {
        const e = err instanceof FolderError ? err : new FolderError("partial", 0, result.files.length + result.extra.length);
        setStep({ kind: "idle", problem: { text: `Saved ${e.saved} of ${e.total} photos. The rest couldn't be saved.`, retry: "again" } });
      }
    }
  };

  const share = async (result: SaveAllResult, to: SaveAllTarget, photos: StudioPhoto[]) => {
    try {
      await navigator.share({ files: result.files });
      // The phone shares only the listing's photos (Facebook 7); it says what stayed in the app
      setStep({ kind: "idle", saved: savedLine(result), checks: checksOf(result, photos, to, "files"), note: [leftOutNote(result.leftOut, false), phoneExtraNote(result, to)].filter(Boolean).join("\n") || undefined });
    } catch (err) {
      // Closing the share sheet isn't a problem; anything else falls back to the ZIP
      if (err instanceof DOMException && err.name === "AbortError") setStep({ kind: "idle" });
      else {
        download(await zipOf(result));
        setStep({ kind: "idle", saved: savedLine(result), checks: checksOf(result, photos, to, "files"), note: leftOutNote(result.leftOut, true) });
      }
    }
  };

  // The photos still being checked: looked at again until every read is done, then Save it / Save them wakes
  const waitingOn = idle0(step)?.checks?.checking ?? [];
  const waitingKey = waitingOn.map((p) => p.imageId).join(",");
  const [checksDone, setChecksDone] = useState(false);
  useEffect(() => {
    setChecksDone(false);
    if (!waitingKey) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const reads = await Promise.all(waitingKey.split(",").map((id) => readText(id).catch(() => undefined)));
      if (stopped) return;
      if (reads.every((t) => !reading(t))) setChecksDone(true);
      else timer = setTimeout(() => void look(), 4000);
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waitingKey]);
  const saveChecking = (checks: Checks) => {
    const late = { plan: checks.late, dirs: checks.dirs };
    return checks.via === "folder" ? saveToFolder(false, checks.checking, late) : saveFiles(checks.to, checks.checking, late);
  };
  // Show: the first not yet opened, then the next; in the editor, where covers can be added by hand
  const showUnchecked = (keys: string[]) => {
    const next = keys.find((k) => !shownUnchecked.has(k)) ?? keys[0];
    if (keys.every((k) => shownUnchecked.has(k))) keys.forEach((k) => shownUnchecked.delete(k));
    shownUnchecked.add(next);
    location.hash = `#/photo/${next}`;
  };

  const none = chosen.length === 0;
  const link = "min-h-11 px-1 text-sm underline underline-offset-2 text-accent disabled:opacity-40";
  const zipInstead = <button type="button" className={link} disabled={none} onClick={() => void saveFiles(target)}>Download a ZIP instead</button>;
  const changeFolder = <button type="button" className={link} disabled={none} onClick={() => void saveToFolder(true)}>Change folder</button>;
  const idle = step.kind === "idle" ? step : undefined;
  return (
    <div ref={bar} role="region" aria-label="Selected photos"
      className="fixed z-30 inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto max-w-3xl rounded-sheet bg-panel shadow-float border p-3 space-y-2">
      {step.kind === "preparing" ? (
        <div className="flex items-center gap-3">
          <p role="status" className="flex-1 text-sm">Preparing {step.total} photo{step.total === 1 ? "" : "s"}… {step.done} of {step.total}</p>
          <Button className="min-h-11" onClick={() => { stop.current?.abort(); setStep({ kind: "idle" }); }}>Cancel</Button>
        </div>
      ) : step.kind === "parts" ? (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="flex-1 text-sm">{partsLine(step)}</p>
            {step.ready && (
              <Button kind="primary" icon={step.ready.share ? "share" : undefined} className="min-h-11" onClick={() => deliver.current?.()}>
                {step.ready.share ? `Save part ${step.ready.part.index} to Photos` : `Download part ${step.ready.part.index}`}
              </Button>
            )}
            <Button className="min-h-11" onClick={() => stop.current?.abort()}>Cancel</Button>
          </div>
          <p className="text-sm text-muted">Keep this page open until every part is saved. Parts already saved stay saved.</p>
        </div>
      ) : step.kind === "writing" ? (
        <p role="status" className="min-h-11 flex items-center text-sm">Saving {step.total} photo{step.total === 1 ? "" : "s"}…</p>
      ) : step.kind === "share" ? (
        <div className="flex items-center gap-3">
          <p role="status" className="flex-1 text-sm">
            {step.result.files.length} photo{step.result.files.length === 1 ? " is" : "s are"} ready.
          </p>
          <Button kind="primary" icon="share" className="min-h-11" onClick={() => void share(step.result, step.to, step.photos)}>Save {step.result.files.length} to Photos</Button>
        </div>
      ) : (
        <>
          {idle?.saved && (
            <div role="status" className="flex flex-wrap items-center gap-x-3 text-sm">
              <span className="font-medium">{idle.saved}</span>
              {idle.inFolder && <button type="button" className={link} onClick={() => setHowTo(true)}>Show how to add them on eBay</button>}
              {idle.inFolder && changeFolder}
            </div>
          )}
          {idle?.note && <p role="status" className="text-sm text-muted whitespace-pre-line">{idle.note}</p>}
          {idle?.checks && idle.checks.checking.length > 0 && (
            <div role="status" className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
              <span id="serial-checking">{idle.checks.all ? "These photos are still being checked for serial numbers." : checkingLine(idle.checks.checking.length)}</span>
              {/* Dimmed, still focusable, until every one of them has been read; then it saves only those */}
              <Button className={`min-h-11 ${checksDone ? "" : "opacity-40 cursor-default"}`} aria-disabled={!checksDone || undefined} aria-describedby="serial-checking"
                onClick={checksDone ? () => void saveChecking(idle.checks!) : undefined}>{saveCheckingLabel(idle.checks.checking.length)}</Button>
            </div>
          )}
          {idle?.checks && idle.checks.unchecked.length > 0 && (
            <div role="alert" className="flex flex-wrap items-center gap-x-3 text-sm text-warn">
              <span>{uncheckedLine(idle.checks.unchecked.length)}</span>
              <button type="button" className={link} onClick={() => showUnchecked(idle.checks!.unchecked)}>Show</button>
            </div>
          )}
          {idle?.problem && (
            <div role="alert" className="flex flex-wrap items-center gap-x-3 text-sm text-warn">
              <span>{idle.problem.text}</span>
              {idle.problem.retry === "pick" && <button type="button" className={link} onClick={() => void saveToFolder(true)}>{folder ? "Pick another folder" : "Pick a folder"}</button>}
              {idle.problem.retry === "again" && <button type="button" className={link} onClick={() => void saveToFolder(false)}>Try again</button>}
              {zipInstead}
            </div>
          )}
          {phone ? (
            <div className="flex flex-wrap items-center gap-2 *:whitespace-nowrap max-sm:*:flex-1">
              <Button kind="primary" className="min-h-11" disabled={none} onClick={() => void saveFiles("ebay")}>Save all for eBay</Button>
              <Button className="min-h-11" disabled={none} onClick={() => void saveFiles("facebook")}>Save all for Facebook</Button>
              <Button className="min-h-11 text-warn" disabled={none} onClick={onDelete}>Delete</Button>
              {collage && <Button className="min-h-11" onClick={collage.onClick}>{collage.label}</Button>}
            </div>
          ) : (
            <div className="flex flex-wrap items-start gap-2">
              <div role="radiogroup" aria-label="Sized for" className="flex gap-1.5 min-h-11 items-center">
                {TARGETS.map((t) => (
                  <Chip key={t.id} role="radio" aria-checked={target === t.id} active={target === t.id} onClick={() => setTarget(t.id)}>{t.label}</Chip>
                ))}
              </div>
              <div className="flex flex-col">
                {folders ? (
                  <Button kind="primary" className="min-h-11 whitespace-nowrap" disabled={none} onClick={() => void saveToFolder(false)}>
                    {folder ? `Save to ${folder.name}` : "Save to folder…"}
                  </Button>
                ) : (
                  <Button kind="primary" className="min-h-11 whitespace-nowrap" disabled={none} onClick={() => void saveFiles(target)}>Save as ZIP</Button>
                )}
              </div>
              <Button className="min-h-11 text-warn" disabled={none} onClick={onDelete}>Delete</Button>
              {collage && <Button className="min-h-11 whitespace-nowrap" onClick={collage.onClick}>{collage.label}</Button>}
              <label className={`ml-auto flex min-h-11 items-center gap-2 text-sm ${drafts ? "cursor-pointer" : "text-muted"}`}>
                <input type="checkbox" className="size-5 accent-accent" disabled={!drafts} checked={withText && drafts} onChange={(e) => setWithText(e.target.checked)} />
                {drafts ? "Include listing text" : "No listing texts yet"}
              </label>
              <p className="basis-full text-sm text-muted">
                {!folders ? "One folder per item inside, main photo first."
                  : folder ? <>{changeFolder}<span className="mx-1">·</span>{zipInstead}</>
                  : <>Pick a folder once, like {"\u201c"}eBay photos{"\u201d"}. Each item gets its own folder of numbered photos, main photo first. {zipInstead}</>}
              </p>
            </div>
          )}
        </>
      )}
      {howTo && <EbayHowTo folder={firstFolder} onClose={() => setHowTo(false)} />}
    </div>
  );
}
