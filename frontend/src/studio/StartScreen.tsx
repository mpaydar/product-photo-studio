import { flagOn } from "../lib/flags";
import { useEffect, useRef, useState } from "react";
import { itemOf, reloadItems, useItems } from "../items/useItems";
import { MovedToast, PutInFolder } from "../items/PutInFolder";
import { moveToItem, type Moved } from "../items/api";
import { flyInto, photosAt } from "../items/flyIn";
import { PHOTOS_TYPE } from "../items/ItemCards";
import { whyNot } from "../items/problems";
import { loadLocalEdit } from "./edits";
import { richerTagged, useRicherCheck } from "./richerAuto";
import { useCollages, type SavedCollage } from "../collage/collages";
import { isCurrent, JOB, keptJob, type FileJob } from "../collage/fileJob";
import { request } from "../lib/http";
import { useNear } from "../lib/useNear";
import { DeleteAllDialog, ItemCards, SaveAllBar } from "./screens";
import { DeletedToast } from "./DeletedToast";
import { photoUrl } from "./server";
import { collageSources, framePart, photoSources, tileSizes } from "./tiles";
import { UNREADABLE, photosRemembered, usePhotos, type StudioPhoto } from "./photos";
import { batchLine } from "./progress";
import { Segments } from "./ProgressBar";
import { tileLabel } from "./tile";
import { StartSteps } from "./StartSteps";
import { Button, IconButton, Notice } from "./ui";
import { UploadNotes } from "./UploadNotes";

const ACCEPT = "image/jpeg,image/png,image/webp";

/** A tile's state in a few words: the server's real step where it reports one. */
function tileStatus(photo: StudioPhoto): string {
  switch (photo.status) {
    case "uploading":
      if (photo.note) return "Waiting";
      return photo.size && photo.sent !== undefined ? `Uploading ${Math.round((100 * Math.min(photo.sent, photo.size)) / photo.size)}%` : "Uploading…";
    case "waiting":
      return photo.waitReason === "low_memory" ? "Waiting for room" : (photo.ahead ?? 0) > 0 ? "Waiting" : "Starting…";
    case "removing":
      return photo.stage === "finding" ? "Finding the item…" : photo.stage === "edges" ? "Cleaning the edges…" : "Removing background…";
    case "failed":
      return photo.imageId ? "Couldn't remove the background" : "Not uploaded";
    case "ready":
      return photo.stopped && !photo.cutoutRevision ? "Background kept" : "Ready to edit";
  }
}

/** The latest photos added together, while any of them is unfinished or failed. */
function BatchProgress({ photos }: { photos: StudioPhoto[] }) {
  const { keepBackground } = usePhotos();
  const group = photos.find((p) => p.group && batchLine(photos.filter((q) => q.group === p.group)))?.group;
  const members = photos.filter((p) => p.group === group);
  const line = group ? batchLine(members) : null;
  if (!line) return null;
  const ready = line.segments.filter((x) => x === "ready").length;
  const stop = () => {
    if (!window.confirm(`Stop the remaining ${line.waiting}? The ${ready} done are kept.`)) return;
    for (const p of members) if (p.status === "waiting") keepBackground(p.key);
  };
  return (
    // A compact row under the header, above the fold on any phone; tapping it goes to the photos
    <div className="flex items-center gap-2 min-h-14 rounded-control border bg-panel pl-3 pr-1">
      <button type="button" className="flex-1 min-w-0 min-h-11 py-1.5 text-left space-y-1.5 outline-none focus-visible:ring-2 ring-accent rounded-control"
        onClick={() => document.getElementById("your-photos")?.scrollIntoView({ behavior: "smooth" })}>
        <span role="status" className="block text-sm font-semibold truncate">
          {line.text.split(" · ").map((part, i) => <span key={i} className={i > 0 ? "text-warn" : ""}>{i > 0 ? " · " : ""}{part}</span>)}
          {line.text.includes("failed") && <span className="text-warn"> · See it</span>}
        </span>
        <Segments segments={line.segments} />
      </button>
      <span aria-hidden className="text-muted text-lg shrink-0 pr-2">›</span>
      {line.waiting > 0 && <Button kind="quiet" className="text-sm! shrink-0" onClick={stop}>Stop</Button>}
    </div>
  );
}

/** The server's collages were asked for once, so coming back Home decides at once. */
let collagesPulled = false;
/** Without an answer from the server in this time, the welcome shows. */
const DECIDE_MS = 2000;

/** Where the photos will be, while the list loads. */
const Placeholders = () => (
  <div aria-hidden="true" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
    {[0, 1, 2, 3, 4].map((i) => <div key={i} className={`aspect-square rounded-control waiting-place ${i === 4 ? "hidden lg:block" : i === 3 ? "sm:hidden lg:block" : ""}`} />)}
  </div>
);

export function StartScreen({ missing }: { missing: boolean }) {
  const { photos, problem, add, remove, removeMany, clearProblem } = usePhotos();
  const items = useItems();
  // Each ready photo's cutout is checked once for lifted blacks; the cards then show the tag
  const [, recheck] = useState(0);
  useRicherCheck(photos, () => recheck((n) => n + 1));
  // Photos taken on another device show up when this page comes back into view
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && void usePhotos.getState().refresh();
    look();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, []);
  const [dragging, setDragging] = useState(false);
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const collagePicker = useRef<HTMLInputElement>(null);
  const { collages, start, remove: removeCollage, pull } = useCollages();
  // Someone with photos or collages here gets straight to them (UX §15)
  const loaded = usePhotos((s) => s.loaded);
  const [remembered] = useState(photosRemembered);
  const known = photos.length > 0 || collages.length > 0 || (!loaded && remembered);
  // The server was slow, so the welcome shows. Photos that arrive now are listed under it: its buttons stay where
  // they are, until the seller adds a photo or asks for the list
  const [waited, setWaited] = useState(false);
  const late = waited && known;
  const returning = known && !late;
  // Collages saved on another device, or before this browser's storage was cleared
  const [pulled, setPulled] = useState(collagesPulled);
  useEffect(() => void pull().finally(() => { collagesPulled = true; setPulled(true); }), [pull]);
  // Nothing here yet, and the server hasn't said: the welcome's words and pictures wait, so nobody sees the wrong
  // page. Its buttons are there from the start, in the same place
  const deciding = !known && !waited && !(loaded && pulled);
  useEffect(() => {
    if (!deciding) return;
    const timer = setTimeout(() => setWaited(true), DECIDE_MS);
    return () => clearTimeout(timer);
  }, [deciding]);
  const files = useCollageFiles(collages.map((c) => c.key));
  const [collageNote, setCollageNote] = useState<{ text: string; change: boolean }>();
  const [selecting, setSelecting] = useState(false);
  const [putting, setPutting] = useState(false);
  const [movedNote, setMovedNote] = useState<{ moved: Moved; name: string; count: number }>();
  const [dropProblem, setDropProblem] = useState<string>();
  // Dragging photos onto a folder is the computer's (a phone's long press is the system's own)
  const [dragsPhotos] = useState(() => !window.matchMedia("(pointer: coarse)").matches);
  const [selected, setSelected] = useState<string[]>([]);
  const [askDeleteAll, setAskDeleteAll] = useState<string[] | null>(null);
  const [barHeight, setBarHeight] = useState(0);
  const stopSelecting = () => { setSelecting(false); setSelected([]); setCollageNote(undefined); };
  // Escape leaves select mode, unless a dialog is open over it
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=dialog],[role=alertdialog]")) stopSelecting();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);

  /** 2 to 4 photos make a collage at once. More are cut to the first 4, saying so; 1 asks for another. */
  const makeCollage = (keys: string[], fromFiles: boolean) => {
    if (keys.length < 2) {
      setCollageNote({ text: "A collage needs at least 2 photos. Choose one more.", change: true });
      return false;
    }
    setCollageNote(keys.length > COLLAGE_LIMIT ? { text: `A collage holds up to ${COLLAGE_LIMIT} photos. The first ${COLLAGE_LIMIT} are used.`, change: fromFiles } : undefined);
    window.location.hash = `/collage/${start(keys.slice(0, COLLAGE_LIMIT))}`;
    return true;
  };
  const pickForCollage = (list: FileList | null | undefined) => {
    const files = [...(list ?? [])];
    if (files.length === 0) return;
    // One photo chosen before counts, so "Choose one more" works
    const before = selecting && selected.length === 1 ? selected : [];
    if (before.length + files.length < 2) {
      // The one photo is kept, so choosing more adds to it
      const [key] = add(files, { cutout: false });
      setSelected([key]);
      setSelecting(true);
      setWaited(false);
      setCollageNote({ text: "A collage needs at least 2 photos. Choose one more, or select it below.", change: true });
      return;
    }
    // Only the photos used are uploaded, and none is sent to the AI until set to Cut out
    const used = files.slice(0, COLLAGE_LIMIT - before.length);
    setSelecting(false);
    setSelected([]);
    makeCollage([...before, ...add(used, { cutout: false })], true);
    if (before.length + files.length > COLLAGE_LIMIT) sessionStorage.setItem("studio.collageNote", `A collage holds up to ${COLLAGE_LIMIT} photos. The first ${COLLAGE_LIMIT} were used.`);
  };

  const pick = (list: FileList | null | undefined) => {
    const files = [...(list ?? [])];
    if (files.length === 0) return;
    const keys = add(files);
    setWaited(false);
    if (keys.length === 1) window.location.hash = `/photo/${keys[0]}`;
  };
  const latestPick = useRef(pick);
  useEffect(() => {
    latestPick.current = pick;
  });

  // Dropping or pasting works anywhere on the page
  useEffect(() => {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      latestPick.current(e.dataTransfer?.files);
    };
    const paste = (e: ClipboardEvent) => latestPick.current(e.clipboardData?.files);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, []);

  const input = (ref: typeof library, options: { capture?: "environment"; multiple?: boolean }) => (
    <input ref={ref} type="file" accept={ACCEPT} hidden {...options} onChange={(e) => {
      pick(e.target.files);
      e.target.value = ""; // So the same photo can be picked again
    }} />
  );

  return (
    <div className="min-h-dvh safe-top safe-bottom">
      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-6 lg:py-12 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-x-3 whitespace-nowrap">
          <p className="font-bold shrink-0">Product Photo Studio</p>
          {/* As tall as the name beside it, so nothing moves when it appears */}
          <span role="status">
            {late && (
              <button type="button" className="-my-2.5 min-h-11 px-2 -mr-2 font-semibold text-accent rounded-control outline-none focus-visible:ring-2 ring-accent"
                onClick={() => { setWaited(false); window.scrollTo(0, 0); }}>Your photos ›</button>
            )}
          </span>
          {/* Only set for trial versions */}
          {import.meta.env.VITE_PREVIEW_NOTE && <p className="text-[13px] text-muted">{import.meta.env.VITE_PREVIEW_NOTE}</p>}
        </div>
        {flagOn("printCatalog") && <a href="#/print" className="inline-flex items-center min-h-11 font-semibold underline underline-offset-4">Print catalog</a>}
        {!late && <BatchProgress photos={photos} />}
        {!late && (() => {
          // A collage file the server made or is making: above the fold, like the batch row
          const doneKey = collages.find((c) => files[c.key] === "done")?.key;
          const makingKey = collages.find((c) => files[c.key] === "making")?.key;
          const key = doneKey ?? makingKey;
          if (!key) return null;
          const n = collages.length - collages.findIndex((c) => c.key === key);
          return (
            <a href={`#/collage/${key}`} onClick={() => { if (doneKey) sessionStorage.setItem("studio.openSave", key); }}
              className="flex items-center gap-2 min-h-14 rounded-control border bg-panel pl-3 pr-1 outline-none focus-visible:ring-2 ring-accent">
              <span role="status" className="flex-1 min-w-0 truncate text-sm font-semibold">
                {doneKey ? <>Your collage is ready<span className="text-accent"> · Save it</span></> : `Making your collage… (Collage ${n})`}
              </span>
              <span aria-hidden className="text-muted text-lg shrink-0 pr-2">›</span>
            </a>
          );
        })()}
        <UploadNotes />
        {missing && <Notice>That photo is no longer available. Please add it again.</Notice>}
        {problem && (
          <Notice onClose={clearProblem}>
            {problem}
            {problem === UNREADABLE && (
              <button type="button" className="ml-2 underline underline-offset-4 font-semibold min-h-11" onClick={() => { clearProblem(); library.current?.click(); }}>Choose another photo</button>
            )}
          </Notice>
        )}

        <section className={`rounded-sheet ${returning ? "py-2" : "grid gap-4 max-[379px]:gap-3 lg:gap-9 lg:pt-4 lg:pb-8"} ${dragging ? "bg-accent-soft outline-2 outline-dashed outline-accent outline-offset-8" : ""}`}>
          {deciding && <span role="status" className="sr-only">Opening your photos…</span>}
          {returning ? (
            // A returning seller gets straight to their photos: a compact add row, no welcome (UX §15, interim)
            <h1 className="sr-only">Your photos</h1>
          ) : (
            <>
              <h1 className={`${deciding ? "waiting-place rounded-control *:invisible " : ""}font-display font-extrabold text-[min(10vw,40px)] max-[379px]:text-[8.6vw] lg:text-[64px] leading-[0.97] tracking-[-0.02em] text-balance lg:text-center`}>
                <span>Make your item look worth buying.</span>
              </h1>
              {/* What they'll get, before the button that starts it */}
              <StartSteps waiting={deciding} />
            </>
          )}
          <div className={returning ? "" : "flex flex-col items-center text-center"}>
          {returning ? (
          <div className="grid grid-cols-2 not-pointer-coarse:flex gap-3">
            <Button kind="primary" icon="camera" className="min-h-13 not-pointer-coarse:hidden" onClick={() => camera.current?.click()}>
              Take photo
            </Button>
            <Button icon="photos" className="min-h-13 pointer-coarse:col-auto col-span-2 not-pointer-coarse:bg-accent not-pointer-coarse:border-accent not-pointer-coarse:text-accent-ink" onClick={() => library.current?.click()}>
              Choose photos
            </Button>
          </div>
          ) : (
            <>
              <div className="w-full flex flex-col gap-3 not-pointer-coarse:items-center">
                <Button kind="primary" icon="photos" className="min-h-15 px-8! text-[20px]!" onClick={() => library.current?.click()}>Add your photos</Button>
                <Button icon="camera" className="min-h-13 not-pointer-coarse:hidden" onClick={() => camera.current?.click()}>Take photos</Button>
              </div>
              <p className="mt-4 text-muted text-balance lg:text-lg">
                <span className="font-semibold text-ink">Made for resellers:</span> many photos at once, marketplace sizes, eBay rule warnings, location removed.
              </p>
            </>
          )}
          {returning ? (
            <button type="button" className="mt-2 flex w-full items-center gap-3 min-h-11 text-left rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => collagePicker.current?.click()}>
              <CollageIcon />
              <span className="flex-1"><span className="font-semibold">Collage</span><span className="text-muted"> · several photos in one picture</span></span>
              <span aria-hidden className="text-muted">›</span>
            </button>
          ) : (
          <button type="button" className="mt-4 flex items-center gap-3 min-h-11 text-left rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => collagePicker.current?.click()}>
            <CollageIcon />
            <span>
              <span className="block font-semibold underline underline-offset-4 decoration-1">Collage</span>
              <span className="block text-sm text-muted">Several photos in one picture</span>
            </span>
          </button>
          )}
          {collageNote && (
            <p role="status" className="mt-3 text-sm max-w-sm">
              {collageNote.text}{" "}
              {collageNote.change && <button type="button" className="underline min-h-11" onClick={() => collagePicker.current?.click()}>Change</button>}
            </p>
          )}
          <p className={`${returning ? "mt-1" : "mt-4"} text-sm text-muted hidden not-pointer-coarse:block`}>You can also drop photos here or paste one.</p>
          </div>
          {input(camera, { capture: "environment" })}
          {input(library, { multiple: true })}
          <input ref={collagePicker} type="file" accept={ACCEPT} hidden multiple onChange={(e) => {
            pickForCollage(e.target.files);
            e.target.value = "";
          }} />
        </section>

        {/* Items (only when the server has them): the Continue card and one card per started item */}
        {items && (items.length > 0 || photos.length > 0) && <ItemCards items={items} onNewFolder={photos.length > 0 ? () => setSelecting(true) : undefined}
          onDropPhotos={(folder, name, keys) => {
            const ids = photos.filter((p) => keys.includes(p.key) && p.imageId).map((p) => p.imageId!);
            if (!ids.length) return;
            setDropProblem(undefined);
            moveToItem(folder, ids).then((moved) => {
              if (selecting) stopSelecting();
              setMovedNote({ moved, name, count: ids.length });
              reloadItems();
              void flyInto(folder.id);
            }, (err) => setDropProblem(`The photos couldn't be moved. ${whyNot(err)}`));
          }} />}
        {dropProblem && <p role="alert" className="text-sm text-warn">{dropProblem}</p>}

        {returning && !loaded && photos.length === 0 && (
          <section role="status">
            <h2 className="text-lg font-semibold mb-3 min-h-11 flex items-center">Your photos</h2>
            <Placeholders />
          </section>
        )}
        {photos.length > 0 && (
          <section id="your-photos" className="scroll-mt-4">
            <div className="flex items-center justify-between mb-3 gap-2">
              <h2 className="text-lg font-semibold whitespace-nowrap" aria-live="polite">{selecting ? `${selected.length} selected` : "Your photos"}</h2>
              {selecting ? (
                <div className="flex items-center gap-1 whitespace-nowrap">
                  <Button kind="quiet" onClick={() => setSelected(photos.map((p) => p.key))}>Select all</Button>
                  <Button kind="quiet" onClick={stopSelecting}>Cancel</Button>
                </div>
              ) : (
                <Button kind="quiet" onClick={() => {
                  setSelecting(true);
                  // The heading and first row in view, above the bar
                  document.getElementById("your-photos")?.scrollIntoView({ block: "start", behavior: "smooth" });
                }}>Select…</Button>
              )}
            </div>
            <ul style={selecting ? { paddingBottom: barHeight + 24 } : undefined} className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3`}>
              {photos.map((photo) => {
                const richer = richerTagged(photo.key, loadLocalEdit(photo.key));
                return (
                <li key={photo.key} data-photo-key={photo.key} className={`relative rounded-control border bg-panel overflow-hidden ${selected.includes(photo.key) && selecting ? "outline-2 outline-accent" : ""}`}
                  draggable={dragsPhotos && !!photo.imageId && !!items}
                  onDragStart={(e) => {
                    // The selection if this photo is in it, else this photo
                    const keys = selecting && selected.includes(photo.key) ? selected : [photo.key];
                    e.dataTransfer.setData(PHOTOS_TYPE, JSON.stringify(keys));
                    e.dataTransfer.effectAllowed = "move";
                  }}>
                  {selecting && (
                    <button type="button" aria-pressed={selected.includes(photo.key)} aria-label={`Select ${photo.name}`}
                      className="absolute inset-0 z-10 flex items-start justify-start p-1 outline-none focus-visible:ring-2 ring-inset ring-accent"
                      onClick={() => setSelected((s) => (s.includes(photo.key) ? s.filter((k) => k !== photo.key) : [...s, photo.key]))}>
                      <span className={`m-1.5 grid place-items-center size-8 rounded-full border-2 text-sm font-bold shadow-float ${selected.includes(photo.key) ? "bg-accent border-accent text-accent-ink" : "bg-panel/90 border-ink/40"}`}>
                        {selected.includes(photo.key) ? selected.indexOf(photo.key) + 1 : ""}
                      </span>
                    </button>
                  )}
                  <a href={`#/photo/${photo.key}`} tabIndex={selecting ? -1 : undefined} aria-label={tileLabel(photo.name, tileStatus(photo), richer)} className="block outline-none focus-visible:ring-2 ring-inset ring-accent">
                    <span className="relative block">
                      <Thumb photo={photo} />
                      {/* Applied by itself, so the card says so */}
                      {richer && (
                        <span className="absolute left-1.5 bottom-1.5 rounded-full bg-toast text-ink text-xs font-medium px-2 py-0.5">Richer darks</span>
                      )}
                    </span>
                    <span className="block pl-3 pr-12 py-2.5 text-sm">
                      <span className="block truncate font-medium">{photo.name}</span>
                      <span className={`block truncate ${photo.status === "failed" ? "text-warn" : "text-muted"}`}>
                        {tileStatus(photo)}
                      </span>
                    </span>
                  </a>
                  <IconButton icon="trash" label={`Delete ${photo.name}`} className="absolute bottom-1.5 right-0.5 text-muted" onClick={() => {
                    void remove(photo.key);
                  }} />
                  {/* The other angles buyers look for, from this photo's item */}
                  {!selecting && itemOf(items, photo.imageId) && (
                    <a href={`#/item/${itemOf(items, photo.imageId)!.id}`} aria-label={`More angles of ${photo.name}`}
                      className="absolute top-0 right-0 min-h-11 min-w-11 grid place-items-center p-1.5 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset">
                      <span className="rounded-full bg-panel/90 border shadow-float px-2.5 py-1 text-xs font-semibold">+ Angles</span>
                    </a>
                  )}
                </li>
                );
              })}
            </ul>
          </section>
        )}

        {collages.length > 0 && (
          <section>
            <h2 className="text-lg font-semibold mb-3">Your collages</h2>
            <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {collages.map((c, i) => (
                <li key={c.key} className="relative rounded-control border bg-panel overflow-hidden">
                  <a href={`#/collage/${c.key}`} onClick={() => { if (files[c.key] === "done") sessionStorage.setItem("studio.openSave", c.key); }} className="block outline-none focus-visible:ring-2 ring-inset ring-accent">
                    <span className="block aspect-square bg-paper">
                      {c.thumb ? <img src={c.thumb} alt="" className="size-full object-contain" /> : c.picture && <CollageSketch collage={c} />}
                    </span>
                    <span className="block pl-3 pr-12 py-2.5 text-sm">
                      <span className="block truncate font-medium">Collage {collages.length - i}</span>
                      {files[c.key] === "done" ? <span className="block truncate font-semibold text-accent">Your collage is ready</span>
                        : files[c.key] === "making" ? <span className="block truncate text-muted">Making your collage…</span>
                        : <span className="block truncate text-muted">{c.picture ? `${c.picture.layers.length} photos` : "Adding photos…"}</span>}
                    </span>
                  </a>
                  <IconButton icon="trash" label={`Delete collage ${collages.length - i}`} className="absolute bottom-1.5 right-0.5 text-muted" onClick={() => {
                    if (window.confirm("Delete this collage? Its photos stay.")) removeCollage(c.key);
                  }} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="text-sm text-muted">
          <a href="/third-party-licenses.txt" target="_blank" rel="noopener" className="underline underline-offset-2 inline-block py-3 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent">Licences</a>
          <span> for the fonts, libraries and AI models this app uses.</span>
        </p>
      </main>
      {/* Over the selection bar while selecting, so Undo stays in reach */}
      <DeletedToast bottom={selecting && barHeight ? barHeight + 24 : undefined} />
      {putting && items && (
        <PutInFolder items={items} photoIds={photos.filter((p) => selected.includes(p.key) && p.imageId).map((p) => p.imageId!)}
          onClose={() => setPutting(false)}
          onDone={(moved, name) => {
            const count = selected.length;
            // Where the photos are, read before Home changes; they fly into the folder once its tile is there
            void flyInto(moved.item.id, photosAt(selected));
            setPutting(false);
            stopSelecting();
            setMovedNote({ moved, name, count });
            reloadItems();
          }} />
      )}
      {movedNote && <MovedToast moved={movedNote} onGone={() => setMovedNote(undefined)} onUndone={() => { setMovedNote(undefined); reloadItems(); }} />}
      {selecting && (
        <SaveAllBar chosen={photos.filter((p) => selected.includes(p.key))}
          putInFolder={items ? () => setPutting(true) : undefined}
          collage={selected.length >= 2 ? { label: selected.length > COLLAGE_LIMIT ? `Make a collage of the first ${COLLAGE_LIMIT}` : `Make a collage of ${selected.length}`, onClick: () => makeCollage(selected, false) } : undefined}
          onDelete={() => {
            const keys = selected;
            // Every photo at once asks first; one or some go at once, with Undo
            if (photos.length > 1 && photos.every((p) => keys.includes(p.key))) return setAskDeleteAll(keys);
            stopSelecting();
            void removeMany(keys);
          }} onHeight={setBarHeight} />
      )}
      {askDeleteAll && (
        <DeleteAllDialog count={askDeleteAll.length} onClose={() => setAskDeleteAll(null)}
          onDelete={() => { const keys = askDeleteAll; setAskDeleteAll(null); stopSelecting(); void removeMany(keys); }} />
      )}
    </div>
  );
}

const COLLAGE_LIMIT = 4;

/**
 * A collage whose picture was drawn in another browser (or not kept here): its layout, each photo in its own
 * frame from the collage's copies on the server, the cutout where it uses one, on its background colour.
 */
function CollageSketch({ collage }: { collage: SavedCollage }) {
  const picture = collage.picture!;
  const { width, height } = picture.output;
  const background = picture.background.kind === "color" ? picture.background.color : "#ffffff";
  const sources = (l: (typeof picture.layers)[number]) => {
    const cutout = l.edit.source.removeBackground ? l.edit.source.cutoutRevision : null;
    if (!collage.serverId) return { src: photoUrl(l.photo.imageId, { revision: cutout, preview: true }), srcSet: photoSources(l.photo.imageId, cutout) };
    const file = `/api/collages/${collage.serverId}/files/${l.photo.imageId}/${cutout ?? 0}`;
    return { src: `${file}?size=preview`, srcSet: collageSources(file) };
  };
  return (
    <span className="flex size-full items-center justify-center p-1">
      <span className="relative block max-h-full max-w-full overflow-hidden" style={{ aspectRatio: `${width} / ${height}`, width: width >= height ? "100%" : "auto", height: height > width ? "100%" : "auto", background }}>
        {picture.layers.map((l) => (
          <img key={l.id} {...sources(l)} sizes={tileSizes(framePart(l.frame, picture.output))} alt="" loading="lazy" className="absolute object-contain"
            style={{ left: `${l.frame.x * 100}%`, top: `${l.frame.y * 100}%`, width: `${l.frame.width * 100}%`, height: `${l.frame.height * 100}%`, transform: l.rotate ? `rotate(${l.rotate}deg)` : undefined }} />
        ))}
      </span>
    </span>
  );
}

const CollageIcon = () => (
  <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" aria-hidden>
    <path d="M4 4h9v16H4zM15 4h5v7h-5zM15 13h5v7h-5z" />
  </svg>
);

function Thumb({ photo }: { photo: StudioPhoto }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (photo.thumb || !photo.file) return;
    const next = URL.createObjectURL(photo.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [photo.thumb, photo.file]);
  // Not opened on this device yet (or added for a collage): the server's small copy, the cutout where there is one
  const revision = photo.stopped ? undefined : photo.cutoutRevision;
  const server = photo.imageId && !photo.file ? photoUrl(photo.imageId, { revision, preview: true }) : undefined;
  const src = photo.thumb ?? url ?? server;
  const srcSet = src === server && photo.imageId ? photoSources(photo.imageId, revision) : undefined;
  const tile = useRef<HTMLSpanElement>(null);
  // What's in this browser already costs nothing to show
  const show = useNear(tile) || src !== server;
  return (
    <span ref={tile} className="block aspect-square checkerboard">
      {src && show && <img src={src} srcSet={srcSet} sizes={TILE_SIZES} alt="" loading="lazy" className="size-full object-contain" />}
    </span>
  );
}

const TILE_SIZES = tileSizes();

/**
 * Files the server is making for collages, kept in storage by the Save sheet: followed here so a seller who
 * left the page sees "Your collage is ready" on the collage. Nothing opens by itself.
 */
function useCollageFiles(keys: string[]): Record<string, "making" | "done"> {
  const [state, setState] = useState<Record<string, "making" | "done">>({});
  const list = keys.join("|");
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const next: Record<string, "making" | "done"> = {};
      for (const key of list.split("|").filter(Boolean)) {
        // Left by another version of the app, or made before the collage changed: not its file
        let job = keptJob(key);
        if (!isCurrent(job, useCollages.getState().collages.find((c) => c.key === key)?.picture)) continue;
        if (job.file.status !== "done") {
          try {
            const file = (await (await request(`/api/collages/${job.serverId}/exports/${job.file.id}`)).json()) as FileJob["file"];
            job = { ...job, file };
            if (file.status === "failed") localStorage.removeItem(JOB(key));
            else localStorage.setItem(JOB(key), JSON.stringify(job));
          } catch {
            // Asked again shortly
          }
        }
        if (job.file.status === "done") next[key] = "done";
        else if (job.file.status !== "failed") next[key] = "making";
      }
      if (stopped) return;
      setState(next);
      if (Object.values(next).includes("making")) timer = setTimeout(() => void look(), 3000);
    };
    void look();
    return () => { stopped = true; clearTimeout(timer); };
  }, [list]);
  return state;
}
