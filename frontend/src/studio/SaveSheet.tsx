import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import { edit, type EditState } from "../editor/editState";
import type { Size } from "../editor/geometry";
import { exportFile, exportSideLimit, type FileFormat } from "../editor/render";
import { usePhotos } from "./photos";
import { loadPicture } from "./pictures";
import { photoUrl, renderOnServer } from "./server";
import { fileName, fileState, photoMarket, safeName, saveCheck, chooseSize, SIZES, sizeOf } from "./saving";
import { readRules } from "../collage/SaveCollageSheet";
import { brokenTexts, lastMarket, type RulesList } from "../collage/rules";
import { RuleBox } from "../collage/RuleBox";
import { hiddenElsewhere } from "./hiddenElsewhere";
import { isRetaken } from "./picture";
import { unaskedLine } from "./saveAll";
import { Button, buttonClass, Chip, Icon, IconButton } from "./ui";

interface Finished {
  file: File;
  url: string;
  width: number;
  height: number;
  /** Size of the photo it was made from. */
  photo: { width: number; height: number };
  reduced: boolean;
}

export async function makeFile(edited: EditState, imageId: string, name: string, format: FileFormat, size?: Size, picture?: number): Promise<Finished> {
  const state = fileState(edited, format);
  const { source, background, brush } = state;
  let photo = size;
  let blob: Blob | undefined;
  if (size && exportSideLimit(state, size) !== Infinity) {
    // Too large to draw on this device. If the server can't do it either, a smaller file is made here; but never of a
    // photo that was retaken meanwhile
    blob = await renderOnServer(imageId, state, format, picture).catch((err) => {
      if (isRetaken(err)) throw err;
      return undefined;
    });
  }
  const reduced = blob === undefined;
  if (!blob) {
    const originalUrl = photoUrl(imageId, { revision: source.originalRevision });
    const [picture, original, backdrop] = await Promise.all([
      loadPicture(source.removeBackground ? photoUrl(imageId, { revision: source.cutoutRevision }) : originalUrl),
      source.removeBackground && brush.some((s) => s.mode === "restore") ? loadPicture(originalUrl) : undefined,
      background.kind === "image" ? loadPicture(photoUrl(background.imageId)) : undefined,
    ]);
    photo = { width: picture.width, height: picture.height };
    blob = await exportFile(state, { photo: picture, original, background: backdrop }, format);
  }
  const file = new File([blob], fileName(name, state, format), { type: blob.type });
  const url = URL.createObjectURL(blob);
  const { width, height } = await loadPicture(url);
  return { file, url, width, height, photo: photo!, reduced: reduced && exportSideLimit(state, photo!) !== Infinity };
}

const fileSize = (bytes: number) => (bytes < 1e6 ? `${Math.round(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

export function SaveSheet({ photo, state, removing, checking = false, checkingWait, tooMany, otherLacks = [], onEdit, onRetaken, onClose }: {
  /** picture: the number of the one on the screen (picture.ts). */
  photo: { key: string; name: string; imageId: string; size?: Size; picture?: number };
  state: EditState;
  removing: boolean;
  /** The server is still reading the photo for serials (UX Items §4.1): saving waits for it, never blocked. */
  checking?: boolean;
  /** "about 30 s", when the server said how long the check has left. */
  checkingWait?: string;
  /** The parts found didn't fit, so none were hidden: held until the seller chooses to save as it is. */
  tooMany?: string;
  /** The seller kept this version of two: what it shows that the other one doesn't (whatShows). */
  otherLacks?: string[];
  onEdit: (state: EditState) => void;
  /** Retaken on another device: no file goes, and the editor shows the new photo and says why. */
  onRetaken: () => void;
  onClose: () => void;
}) {
  const transparent = state.background.kind === "transparent" && state.source.removeBackground;
  const [chosen, setFormat] = useState<FileFormat>(transparent ? "png" : "jpg");
  // A photo that keeps its real background has nothing transparent to save
  const format: FileFormat = state.source.removeBackground ? chosen : "jpg";
  const [finished, setFinished] = useState<Finished>();
  const [problem, setProblem] = useState<string>();
  const [downloaded, setDownloaded] = useState(false);
  const { key, imageId, name, size, picture } = photo;
  const { width: photoWidth, height: photoHeight } = size ?? {};
  const { photos, markSaved } = usePhotos();
  const isSaved = photos.find((p) => p.key === key)?.saved;
  // eBay's rules: named, never blocking; a copy without the texts on request
  const [rules, setRules] = useState<RulesList>();
  useEffect(() => void readRules().then(setRules), []);
  const broken = brokenTexts(state.texts.map((t) => t.text), rules, photoMarket(state, lastMarket())).filter((b) => b.rule.source === "official");
  const [safeSaved, setSafeSaved] = useState(false);
  // Hidden in another window or on another device, and still showing here: the seller hears it before the file goes out
  const [warned, setWarned] = useState<{ go: () => void }>();
  const knows = useRef(false);
  // Saved while the server couldn't be asked: said with the save, never left out
  const unasked = useRef(false);
  const [unaskedSaved, setUnaskedSaved] = useState(false);
  useEffect(() => {
    setWarned(undefined);
    setUnaskedSaved(false);
  }, [state]);
  /** Runs `go` unless there is something the seller has to know first; then `go` waits for their tap. */
  const unlessHidden = async (go: () => void) => {
    const stored = photos.find((p) => p.key === key);
    const found = await hiddenElsewhere({ key, imageId, cutoutRevision: stored?.cutoutRevision, stopped: stored?.stopped, picture }, state);
    unasked.current = found === "unasked";
    if (found === "retaken") return onRetaken();
    if (found === "hidden") {
      setWarned({ go });
      return;
    }
    goAhead(go);
  };
  /** For this one save: the next one looks again. */
  const goAhead = (go: () => void) => {
    knows.current = true;
    go();
    knows.current = false;
  };
  const saveSafe = async () => {
    try {
      const copy = await makeFile({ ...state, texts: [] }, imageId, name, format, photoWidth && photoHeight ? { width: photoWidth, height: photoHeight } : undefined, picture);
      const a = document.createElement("a");
      a.href = copy.url;
      a.download = safeName(copy.file.name);
      a.click();
      setTimeout(() => URL.revokeObjectURL(copy.url), 60_000);
      setSafeSaved(true);
      setUnaskedSaved(unasked.current);
    } catch (err) {
      if (isRetaken(err)) return onRetaken();
      setProblem((err as Error).message);
    }
  };
  const next = photos.find((p) => p.key !== key && !p.saved && p.imageId);

  // Made as soon as the sheet opens, because phones only allow sharing right after a tap
  useEffect(() => {
    let current = true;
    let url: string | undefined;
    setFinished(undefined);
    setProblem(undefined);
    setDownloaded(false);
    makeFile(state, imageId, name, format, photoWidth && photoHeight ? { width: photoWidth, height: photoHeight } : undefined, picture).then(
      (result) => {
        url = result.url;
        if (current) setFinished(result);
        else URL.revokeObjectURL(result.url);
      },
      (err: Error) => current && (isRetaken(err) ? onRetaken() : setProblem(err.message)),
    );
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [state, imageId, name, format, photoWidth, photoHeight]);

  // Download while it's still checking: saved by itself once the check is done and its covers are in the file
  const [waiting, setWaiting] = useState(false);
  const [skipCheck, setSkipCheck] = useState(false);
  const [settled, setSettled] = useState(false);
  const downloadLink = useRef<HTMLAnchorElement>(null);
  const holding = (checking || !!tooMany) && !skipCheck;
  // Too many parts to hide: nothing is being checked, so no "when checked" button and no Share; only the note
  const held = !!tooMany && !checking && !skipCheck;
  useEffect(() => {
    if (!waiting || checking || (tooMany && !skipCheck)) return setSettled(false);
    // A moment for the covers it found to reach the edit, and the file to be made again
    if (!settled) {
      const t = setTimeout(() => setSettled(true), 800);
      return () => clearTimeout(t);
    }
    if (finished) {
      setWaiting(false);
      downloadLink.current?.click();
    }
  }, [waiting, checking, tooMany, skipCheck, settled, finished]);

  // Browsers only offer sharing on secure (https) addresses
  const shareable = finished && navigator.canShare?.({ files: [finished.file] });
  const share = async () => {
    setWarned(undefined);
    try {
      await navigator.share({ files: [finished!.file] });
      markSaved(key);
      setUnaskedSaved(unasked.current);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setProblem("Sharing didn't work. Please download the photo instead.");
    }
  };

  const check = finished && saveCheck(state, finished.photo, { bytes: finished.file.size, format, reduced: finished.reduced }, removing);
  // Phones share to their Photos app; computers save files
  const shareFirst = shareable && window.matchMedia("(pointer: coarse)").matches;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }} className="fixed z-50 inset-x-0 bottom-0 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md max-h-[92dvh] overflow-y-auto rounded-t-sheet sm:rounded-sheet bg-panel outline-none safe-bottom">
          <div className="p-4 pt-2 space-y-3">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-lg font-semibold">Save photo</Dialog.Title>
              <IconButton icon="close" label="Close" onClick={onClose} />
            </div>
            {/* With a rule note the preview is smaller on phones, so both save buttons stay in view */}
            <div className={`grid place-items-center ${broken.length > 0 ? "h-[15dvh] sm:h-[26dvh]" : "h-[30dvh] sm:h-[38dvh]"} rounded-control bg-paper overflow-hidden`}>
              {finished ? <img src={finished.url} alt="Your finished photo" className={`max-w-full ${broken.length > 0 ? "max-h-[15dvh] sm:max-h-[26dvh]" : "max-h-[30dvh] sm:max-h-[38dvh]"} checkerboard`} /> : <p className="bg-panel rounded-control px-3 py-1.5 text-sm">{problem ? "No preview" : "Preparing your photo…"}</p>}
            </div>
            {problem && <p role="alert" className="text-warn">{problem}</p>}
            {otherLacks.length > 0 && <div data-other-hides role="status" className="text-sm text-warn">{otherLacks.map((line) => <p key={line}>This version {line}</p>)}</div>}
            {warned && (
              <div role="alert" className="text-sm text-warn">
                <p>Not saved yet. This photo was changed in another window or on another device, and something hidden there may show here.</p>
                <button type="button" className="min-h-11 underline underline-offset-2 font-semibold rounded outline-none focus-visible:ring-2 ring-accent" onClick={() => goAhead(warned.go)}>Save it as it is here</button>
              </div>
            )}
            <div className="flex flex-wrap gap-2 *:flex-auto *:px-2" role="group" aria-label="Size">
              {SIZES.filter((s) => s.common || s === sizeOf(state)).map((size) => (
                <Chip key={size.name} active={sizeOf(state) === size} onClick={() => onEdit(edit(state, chooseSize(state, size.output)))}>{size.name}</Chip>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Chip active={format === "jpg"} onClick={() => setFormat("jpg")}>JPG, for listings</Chip>
              <Chip active={format === "png"} disabled={!state.source.removeBackground} onClick={() => setFormat("png")}>
                {state.source.removeBackground ? "PNG, transparent" : <>PNG, transparent<span className="block text-xs font-normal">Needs a cut-out photo</span></>}
              </Chip>
            </div>
            <p className="text-sm text-muted min-h-5">
              {finished && `${finished.width} × ${finished.height}, ${fileSize(finished.file.size)}. `}
              {check && <span className={check.warn ? "text-warn" : ""}>{check.text}</span>}
            </p>
            <RuleBox broken={broken} subject={state.texts.filter((t) => t.text.trim()).length > 1 ? "this photo's text" : "this text"} />
            {/* The save buttons stay in view at the sheet's bottom, however long the notes above are */}
            <div className="sticky bottom-0 z-10 -mx-4 px-4 pt-2 pb-1 bg-panel space-y-2">
            <div className={`flex gap-2 ${shareFirst ? "flex-col" : "flex-col-reverse"}`}>
              {shareable && !holding && <Button kind={shareFirst ? "primary" : "plain"} icon="share" className="min-h-13" onClick={() => void unlessHidden(() => void share())}>{shareFirst ? "Share or save to Photos" : "Share"}</Button>}
              {holding && !held ? (
                <Button kind="primary" icon="download" className="min-h-13" disabled={waiting} onClick={() => setWaiting(true)}>
                  {waiting ? "Saving when the check is done…" : "Download when checked"}
                </Button>
              ) : null}
              {finished ? (
                <a ref={downloadLink} hidden={holding} style={holding ? { display: "none" } : undefined} href={finished.url} download={finished.file.name} onClick={(e) => {
                  if (!knows.current) {
                    e.preventDefault();
                    void unlessHidden(() => downloadLink.current?.click());
                    return;
                  }
                  setWarned(undefined);
                  setDownloaded(true);
                  setUnaskedSaved(unasked.current);
                  markSaved(key);
                }} className={`${buttonClass(shareFirst ? "plain" : "primary")} min-h-13`}>
                  <Icon name="download" className="size-5" />
                  {downloaded ? "Download again" : broken.length > 0 ? "Save as it is" : "Download"}
                </a>
              ) : holding ? null : (
                <Button kind="primary" icon="download" className="min-h-13" disabled>Download</Button>
              )}
            </div>
            {holding && tooMany && !checking && (
              <p role="alert" className="text-sm text-warn text-center">
                {tooMany}{" "}
                <button type="button" className="min-h-11 underline underline-offset-2 font-semibold text-ink rounded outline-none focus-visible:ring-2 ring-accent" onClick={() => { setWaiting(false); setSkipCheck(true); }}>Save as it is</button>
              </p>
            )}
            {holding && checking && (
              <p role="status" className="text-sm text-muted text-center">
                Still checking this photo for serials…{checkingWait && <span aria-hidden> {checkingWait}.</span>}{" "}
                <button type="button" className="min-h-11 underline underline-offset-2 font-semibold text-ink rounded outline-none focus-visible:ring-2 ring-accent" onClick={() => { setWaiting(false); setSkipCheck(true); }}>Save without checking</button>
              </p>
            )}
            {broken.length > 0 && <Button className="min-h-13 w-full" onClick={() => void unlessHidden(() => void saveSafe())}>Make an eBay-safe copy</Button>}
            </div>
            {safeSaved && <p role="status" className="text-sm text-center">Saved a copy without the text. Text that is part of the photo stays.</p>}
            {downloaded && <p role="status" className="text-sm text-center">Saved to your downloads.</p>}
            {unaskedSaved && <p role="status" className="text-sm text-center">{unaskedLine(1, 1)}</p>}
            {isSaved && next && (
              <a href={`#/photo/${next.key}`} className={`${buttonClass("quiet")} w-full text-accent`}>Next photo</a>
            )}
            {finished && !shareable && (
              <p className="text-sm text-muted text-center hidden pointer-coarse:block">To add it to your Photos app, touch and hold the picture above, then choose to save it.</p>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
