import { CANT_SAVE, inApp, NO_SAVE_IMAGE } from "../lib/inApp";
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { request } from "../lib/http";
import { Button, Chip, Icon, IconButton } from "../studio/ui";
import { PREVIEW_SIDE } from "../studio/pictures";
import { croppedSize, placeSubject } from "../editor/geometry";
import { useCollages } from "./collages";
import { coveredPart, uncheckedLine } from "../studio/saveAllCovers";
import { namesOf } from "./serials";
import { collageFileName } from "./fileName";
import { isCurrent, isHeld, JOB, keptJob, pictureMark, type FileJob, type ServerFile } from "./fileJob";
import { framePixels, type PictureState } from "./pictureState";
import { exportCollage, type CollagePictures } from "./render";
import { RuleBox, RuleWhy } from "./RuleBox";
import { brokenRules, lastMarket, rememberMarket, ruleLine, ruleLink, safeCopy, safeCopyNote, saveSize, type Broken, type Market, type RulesList } from "./rules";

type Format = "jpg" | "png";

let rulesOnce: Promise<RulesList | undefined> | undefined;
/** The server's rules list, asked once per visit. Without it there are simply no notes. */
export const readRules = () => (rulesOnce ??= request("/api/rules").then((r) => r.json() as Promise<RulesList>, () => undefined));

const MARKETS: { id: Market; name: string }[] = [
  { id: "facebook", name: "Facebook" },
  { id: "ebay", name: "eBay" },
  { id: "other", name: "Other sizes" },
];


/**
 * True when a photo would be drawn larger than the phone's 1600 px preview has pixels for, so the computer
 * should make the file from the full photos. Screenshots already use their full file.
 */
export function wouldStretch(picture: PictureState, sizes: Record<string, { width: number; height: number }>): boolean {
  return picture.layers.some((l) => {
    if (l.kind === "screenshot") return false;
    const size = sizes[l.id];
    if (!size) return false;
    const scale = Math.min(1, PREVIEW_SIDE / Math.max(size.width, size.height));
    const preview = croppedSize(l.edit, { width: size.width * scale, height: size.height * scale });
    const frame = framePixels(l.frame, picture.output);
    // Drawn exactly as the collage draws it: its fill, zoom and crop
    const drawn = placeSubject(l.edit, preview, { width: frame.width, height: frame.height });
    return drawn.width / preview.width > STRETCH;
  });
}

/** A fifth larger than the preview's pixels is still sharp on a listing; more than that goes to the computer. */
const STRETCH = 1.2;

interface Made {
  url: string;
  file: File;
  safe: boolean;
}

export function SaveCollageSheet({ collageKey, photoName, picture, pictures, sizes, waiting, serials, erased, onResize, onWait, onSaved, onClose }: {
  collageKey: string;
  /** The first photo's name, for the file's: collage-laptop-ebay.jpg. */
  photoName: string;
  picture: PictureState;
  pictures: CollagePictures;
  sizes: Record<string, { width: number; height: number }>;
  /** Photos whose background is still being removed. */
  waiting: number;
  /** Names of photos not read for serial numbers yet, which nothing is saved before; how many couldn't be, and were covered. */
  serials: { waiting: string[]; unchecked: number; covered: number; slow: boolean };
  /** Photos shown with their background, and so with what was erased on them. */
  erased?: { line: string; onHide: () => void; onCut: () => void };
  /** Puts the chosen size on the collage, so the saved collage and its file agree. */
  onResize: (output: { width: number; height: number }) => void;
  /** Closes the sheet and saves once the cutouts are in. */
  onWait: () => void;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { collages, sync } = useCollages();
  // Which collage led by this photo it is, oldest first (the list is newest first)
  const lead = (p?: PictureState) => p?.layers.find((l) => l.kind === "photo")?.photo.imageId;
  const same = collages.filter((c) => c.key === collageKey || (lead(c.picture) !== undefined && lead(c.picture) === lead(picture))).reverse();
  const nth = Math.max(1, same.findIndex((c) => c.key === collageKey) + 1);
  const [market, setMarket] = useState<Market>(() => lastMarket() ?? "facebook");
  const [format, setFormat] = useState<Format>("jpg");
  const [rules, setRules] = useState<RulesList>();
  const [made, setMade] = useState<Made>();
  const [problem, setProblem] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [anyway, setAnyway] = useState(false);
  const [kept, setJob] = useState<FileJob | undefined>(() => keptJob(collageKey));
  // Only a file made from the collage as it is now
  const job = useMemo(() => (isCurrent(kept, picture) ? kept : undefined), [kept, picture]);
  useEffect(() => void readRules().then(setRules), []);

  // The chosen marketplace's size, on the collage itself
  const size = market === "other" ? picture.output : saveSize(picture.output, market);
  const place = market === "other" ? `${size.width}x${size.height}` : market;
  useEffect(() => {
    if (size.width !== picture.output.width || size.height !== picture.output.height) onResize(size);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height]);

  const broken = useMemo(() => brokenRules(picture, rules, market), [picture, rules, market]);
  const official = broken.filter((b) => b.rule.source === "official");
  const stretch = wouldStretch(picture, sizes);
  /** For this save only: the check goes on, and what it finds is still covered. */
  const [unseen, setUnseen] = useState(false);
  const checking = serials.waiting.length > 0 && !unseen;
  const waitingNames = namesOf(serials.waiting);
  const holding = checking || (waiting > 0 && !anyway);

  // Made on the phone, at once, whenever that loses nothing; again when a photo comes in
  const there = Object.keys(pictures.layers).length;
  const making = useRef(0);
  const makeHere = async (safe: boolean): Promise<Made | undefined> => {
    const n = safe ? 0 : ++making.current;
    try {
      const blob = await exportCollage(safe ? safeCopy(picture) : picture, pictures, format);
      if (!safe && n !== making.current) return undefined;
      const file = new File([blob], collageFileName(photoName, place, format, safe, nth), { type: blob.type });
      const next = { url: URL.createObjectURL(file), file, safe };
      // The safe copy is a file beside the collage's own, never in its place
      if (safe) {
        setTimeout(() => URL.revokeObjectURL(next.url), 60_000);
        return next;
      }
      setProblem(undefined);
      setMade(next);
      return next;
    } catch (err) {
      setProblem((err as Error).message);
      return undefined;
    }
  };
  useEffect(() => {
    // The one before is of another collage by now, and mustn't be offered while this one is made, or can't be
    setMade((old) => (old && URL.revokeObjectURL(old.url), undefined));
    if (stretch || holding) return;
    setSaved(undefined);
    void makeHere(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picture, format, stretch, holding, there]);
  useEffect(() => () => setMade((old) => (old && URL.revokeObjectURL(old.url), undefined)), []);

  // Made on the computer from the full photos: it carries on when the page is left
  const keepJob = (next: typeof job) => {
    setJob(next);
    try {
      // Kept once done too, until saved, so "Your collages" can say it's ready
      if (next && next.file.status !== "failed") localStorage.setItem(JOB(collageKey), JSON.stringify(next));
      else localStorage.removeItem(JOB(collageKey));
    } catch {
      // Storage full: it's still followed while the page is open
    }
  };
  const makeThere = async (safe: boolean) => {
    setProblem(undefined);
    setSaved(undefined);
    setFetched(undefined);
    const of = pictureMark(picture);
    try {
      const serverId = await sync(collageKey);
      // Refused or changed meanwhile: a file made there would be of an older collage
      if (!serverId || !isHeld(useCollages.getState().collages.find((c) => c.key === collageKey), of)) throw new Error("This collage couldn't be saved on the computer.");
      const res = await request(`/api/collages/${serverId}/exports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, marketplace: market === "other" ? null : market, safe }),
      });
      keepJob({ serverId, of, file: (await res.json()) as ServerFile });
    } catch (err) {
      setProblem(`${(err as Error).message} ${inApp() ? "Please try again." : "You can save a smaller version now."}`);
    }
  };
  useEffect(() => {
    if (!job || job.file.status === "done" || job.file.status === "failed") return;
    const timer = setTimeout(async () => {
      try {
        const res = await request(`/api/collages/${job.serverId}/exports/${job.file.id}`);
        keepJob({ ...job, file: (await res.json()) as ServerFile });
      } catch {
        keepJob({ ...job }); // Asked again shortly
      }
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  const download = (url: string, name: string, safe: boolean) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    onSaved();
    setSaved(safe ? safeCopyNote(picture) : "Saved to your downloads.");
  };
  // The computer's file, fetched once it is done: then it is saved and shared like one made here, with its own name
  const [fetched, setFetched] = useState<Made>();
  useEffect(() => {
    if (job?.file.status !== "done" || fetched) return;
    let gone = false;
    void request(job.file.download_url).then((r) => r.blob()).then((blob) => {
      if (gone) return;
      const file = new File([blob], collageFileName(photoName, place, format, job.file.safe, nth), { type: blob.type || "image/jpeg" });
      setFetched({ url: URL.createObjectURL(file), file, safe: job.file.safe });
    }, () => setProblem("The finished collage couldn't be fetched. Please try again."));
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.file.status]);
  // Freed a minute later: a download started from it just now must not be cut off
  useEffect(() => () => {
    if (fetched) setTimeout(() => URL.revokeObjectURL(fetched.url), 60_000);
  }, [fetched]);
  const shareable = typeof navigator.canShare === "function" && !!made && navigator.canShare({ files: [made.file] });
  const shareableThere = typeof navigator.canShare === "function" && !!fetched && navigator.canShare({ files: [fetched.file] });
  const share = async (what = made) => {
    if (!what) return;
    setProblem(undefined);
    try {
      await navigator.share({ files: [what.file] });
      setSaved(what.safe ? safeCopyNote(picture) : "Shared.");
      onSaved();
      // The app has no Download to finish this: a changed format makes a new file
      if (inApp() && what === fetched) {
        keepJob(undefined);
        setFetched(undefined);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setProblem(inApp() ? "Sharing didn't work. Please try again." : "Sharing didn't work. Please download the file instead.");
      else if (inApp()) setProblem(NO_SAVE_IMAGE);
    }
  };
  const saveSafe = async () => {
    if (stretch) return void makeThere(true);
    const copy = await makeHere(true);
    if (copy) download(copy.url, copy.file.name, true);
  };
  const shareFirst = shareable && window.matchMedia("(pointer: coarse)").matches;
  const fileReady = job?.file.status === "done";
  const working = job && !fileReady && job.file.status !== "failed";

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content aria-describedby={undefined} onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }} className="fixed z-50 inset-x-0 bottom-0 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md max-h-[92dvh] overflow-y-auto thin-scroll rounded-t-sheet sm:rounded-sheet bg-panel outline-none safe-bottom">
          <div className="p-4 pt-2 space-y-3">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-lg font-semibold">Save collage</Dialog.Title>
              <IconButton icon="close" label="Close" onClick={onClose} />
            </div>

            <div role="group" aria-label="For" className="flex gap-2 *:flex-1">
              {MARKETS.map((m) => (
                <Chip key={m.id} active={market === m.id} onClick={() => {
                  setMarket(m.id);
                  rememberMarket(m.id);
                }}>{m.name}</Chip>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Chip active={format === "jpg"} onClick={() => setFormat("jpg")}>JPG, for listings</Chip>
              <Chip active={format === "png"} onClick={() => setFormat("png")}>PNG</Chip>
            </div>
            <p className="text-sm text-muted">
              {size.width} × {size.height}{made && !made.safe && !stretch ? `, ${Math.max(1, Math.round(made.file.size / 1024))} KB` : ""}
              {stretch && !holding && ". Made on our server from your full-size photos, so large photos stay sharp."}
            </p>

            {broken.length > 0 && <RuleNotes broken={broken} />}

            {problem && <p role={problem === NO_SAVE_IMAGE ? "status" : "alert"} className={problem === NO_SAVE_IMAGE ? "text-sm text-muted" : "text-warn"}>{problem}</p>}

            {!holding && serials.unchecked > 0 && <p className="text-warn">{uncheckedLine(serials.unchecked)}</p>}
            {!holding && serials.covered > 0 && <p role="status">{coveredPart(serials.covered)}</p>}
            {!holding && serials.waiting.length > 0 && <p className="text-warn">A serial number on {waitingNames} may show.</p>}
            {erased && (
              <div className="space-y-2">
                <p className="text-warn">{erased.line}</p>
                <div className="flex gap-2 *:flex-1">
                  <Button onClick={erased.onHide}>Hide part</Button>
                  <Button className="px-2! whitespace-nowrap" onClick={erased.onCut}>Remove background</Button>
                </div>
              </div>
            )}
            {checking ? (
              <div className="rounded-control bg-paper p-3 space-y-2">
                <p role="status">{serials.slow ? `Still checking ${waitingNames} for serial numbers.` : "Checking for serial numbers…"}</p>
                {serials.slow && (
                  <>
                    <Button kind="primary" className="w-full" onClick={onWait}>Keep waiting</Button>
                    <Button className="w-full" onClick={() => setUnseen(true)}>Save without the check</Button>
                    <p className="text-sm text-muted">A serial number on {waitingNames} may show.</p>
                  </>
                )}
              </div>
            ) : holding ? (
              <div className="rounded-control bg-paper p-3 space-y-2">
                <p>{waiting === 1 ? "1 photo still has its background." : `${waiting} photos still have their background.`}</p>
                <div className="flex gap-2 *:flex-1">
                  <Button onClick={() => setAnyway(true)}>Save now</Button>
                  <Button kind="primary" onClick={onWait}>Wait</Button>
                </div>
              </div>
            ) : stretch ? (
              <div className="space-y-2">
                {working && (
                  <p role="status" className="rounded-control bg-paper p-3">
                    {job.file.status === "waiting" ? "Waiting for the current photo to finish. " : "Making your collage… "}
                    You can leave this page.
                  </p>
                )}
                {working && job.file.status === "waiting" && !inApp() && (
                  <Button className="w-full" onClick={() => void makeHere(job.file.safe).then((m) => m && download(m.url, m.file.name, m.safe))}>Save a smaller version now</Button>
                )}
                {job?.file.status === "failed" && <p role="alert" className="text-warn">The collage couldn't be made. Please try again.</p>}
                {fileReady ? (
                  <>
                    <p role="status">Your collage is ready.</p>
                    <div className="flex gap-2 *:flex-1">
                      {!inApp() && <Button kind="primary" icon="download" className="min-h-13" disabled={!fetched} onClick={() => {
                        if (!fetched) return;
                        download(fetched.url, fetched.file.name, fetched.safe);
                        keepJob(undefined);
                        setFetched(undefined);
                      }}>Download</Button>}
                      {inApp() && fetched && !shareableThere && <p role="alert">{CANT_SAVE}</p>}
                      {shareableThere && <Button icon="share" className="min-h-13" onClick={() => void share(fetched)}>{shareFirst ? "Share or save to Photos" : "Share"}</Button>}
                    </div>
                  </>
                ) : !working && (
                  <Button kind="primary" icon="download" className="min-h-13 w-full" onClick={() => void makeThere(false)}>
                    {inApp() ? "Make the collage" : official.length > 0 ? "Save as it is" : "Download"}
                  </Button>
                )}
              </div>
            ) : (
              <div className={`flex gap-2 ${shareFirst ? "flex-col" : "flex-col-reverse"}`}>
                {shareable && <Button kind={shareFirst ? "primary" : "plain"} icon="share" className="min-h-13" onClick={() => void share(made)}>{shareFirst ? "Share or save to Photos" : "Share"}</Button>}
                {inApp() ? made && !shareable && <p role="alert" className="text-center">{CANT_SAVE}</p> : <Button kind={shareFirst ? "plain" : "primary"} icon="download" className="min-h-13" disabled={!made}
                  onClick={() => made && download(made.url, made.file.name, false)}>
                  {official.length > 0 ? "Save as it is" : "Download"}
                </Button>}
              </div>
            )}
            {!holding && official.length > 0 && market === "ebay" && !working && !inApp() && (
              <Button className="w-full min-h-13" onClick={() => void saveSafe()}>Make an eBay-safe copy</Button>
            )}
            {saved && <p role="status" className="text-sm text-center">{saved}</p>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** One line per rule, at most two, the most serious first. Official rules in the calm warning colours; reports in grey. */
function RuleNotes({ broken }: { broken: Broken[] }) {
  const reported = broken.filter((b) => b.rule.source !== "official").slice(0, 2);
  return (
    <div className="space-y-2">
      <RuleBox broken={broken.filter((b) => b.rule.source === "official")} subject="this collage" />
      {reported.map((b) => (
        <p key={b.rule.id} className={b.rule.source === "official" ? "rounded-control note-card p-3 text-sm" : "text-sm text-muted"}>
          {b.rule.source === "official" ? <><span className="font-semibold text-warn"><Icon name="warn" className="inline size-4 -mt-0.5 mr-1" />{ruleLine(b)}</span> {b.what}</> : reportLine(b)}
          <RuleWhy rule={b.rule} />{" "}
          <a href={b.rule.url} target="_blank" rel="noopener noreferrer" className="rounded underline underline-offset-2 whitespace-nowrap relative after:absolute after:-inset-y-3.5 after:inset-x-0 after:content-[''] outline-none focus-visible:ring-2 focus-visible:ring-accent">{ruleLink(b.rule)}</a>
        </p>
      ))}
    </div>
  );
}

/** "Sellers report that Facebook may reject listings with a phone number in the photo. Facebook has published no such rule." */
function reportLine(b: Broken) {
  const where = b.rule.marketplace === "facebook" ? "Facebook" : b.rule.marketplace;
  const found = /phone number/.test(b.what) ? "a phone number" : /web address/.test(b.what) ? "a link" : "contact details";
  return `Reported by sellers: ${where} may reject listings with ${found} in the photo. ${where} has published no such rule.`;
}
