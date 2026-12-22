import { useCallback, useEffect, useRef, useState } from "react";
import { edit, newEditState, withCutout, type EditState } from "../editor/editState";
import { lastSize, withSize } from "./saving";
import { turnedSize } from "../editor/geometry";
import { layOutTexts, loadFonts, Renderer, type Picture } from "../editor/render";
import { change, endGroup, mapHistory, redo, startHistory, undo } from "../lib/history";
import { EditSaver, loadLocalEdit } from "./edits";
import { photosAhead, usePhotos, type StudioPhoto } from "./photos";
import { loadPicture, PREVIEW_SIDE } from "./pictures";
import { LooksPanel } from "./LooksPanel";
import { SaveSheet } from "./SaveSheet";
import { photoUrl } from "./server";
import { Stage, type BrushSettings } from "./Stage";
import { CheckCard, ConfirmLine, CoveredNote, TapMessage, type FixMode } from "./TapPanel";
import { useTaps } from "./useTaps";
import { ToolPanel } from "./ToolPanel";
import { TOOLS, type ToolName } from "./tools";
import { Button, buttonClass, Icon, IconButton } from "./ui";

/** A new photo starts white, at the size chosen last (eBay the first time). */
function startState(): EditState {
  const state: EditState = { ...newEditState(), background: { kind: "color", color: "#ffffff" } };
  return edit(state, withSize(state, lastSize()));
}

/** `from` is the collage this photo was opened from, to go back to. */
export function EditorScreen({ photo, from }: { photo: StudioPhoto; from?: string }) {
  const { retry, keepBackground, setThumb, unreadable, add } = usePhotos();
  const [history, setHistory] = useState(() =>
    startHistory<EditState>(
      loadLocalEdit(photo.key) ?? startState(),
    ),
  );
  const state = history.present;
  const [original, setOriginal] = useState<Picture>();
  const [cutout, setCutout] = useState<Picture>();
  const [backdrop, setBackdrop] = useState<{ id: string; picture: Picture }>();
  const [problem, setProblem] = useState<string>();
  const [fontsReady, setFontsReady] = useState(false);
  const [tool, setTool] = useState<ToolName>("looks");
  const [comparing, setComparing] = useState(false);
  const [brush, setBrush] = useState<BrushSettings>({ mode: "erase", size: 36 });
  const [cropShape, setCropShape] = useState<number>();
  const [selectedText, setSelectedText] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [touching, setTouching] = useState(false);
  const [fixMode, setFixMode] = useState<FixMode>("tap");
  const { key, imageId, file, cutoutRevision, width, height } = photo;

  // The picked file shows at once; after a reload the photo comes from the server
  const source = file ?? (imageId ? photoUrl(imageId, { preview: true }) : undefined);
  useEffect(() => {
    if (!source) return;
    let current = true;
    loadPicture(source, PREVIEW_SIDE, width && height ? { width, height } : undefined).then((p) => current && setOriginal(p), (err: Error) => {
      if (!current) return;
      // A picked file that isn't a picture never opens an empty editor
      if (file) {
        unreadable(key);
        window.location.hash = "/";
      } else setProblem(err.message);
    });
    return () => {
      current = false;
    };
  }, [source, width, height]);

  // The edit's own cutout, which taps change; the photo's until the edit has one
  const shownRevision = state.source.cutoutRevision ?? cutoutRevision;
  useEffect(() => {
    if (!imageId || !shownRevision) return;
    let current = true;
    loadPicture(photoUrl(imageId, { revision: shownRevision, preview: true }), PREVIEW_SIDE, width && height ? { width, height } : undefined).then(
      (picture) => current && setCutout(picture),
      (err: Error) => current && setProblem(err.message),
    );
    return () => {
      current = false;
    };
  }, [imageId, shownRevision, width, height]);

  // Waits for the finger to lift, because a drag in progress would put the old photo back
  useEffect(() => {
    if (!cutout || !cutoutRevision || touching) return;
    // Not an edit of its own, so undo never brings the background back by surprise
    // A tap's revision is newer than the photo's cutout and is kept
    setHistory((h) => mapHistory(h, (s) => (s.source.cutoutRevision !== null && s.source.cutoutRevision >= cutoutRevision ? s : withCutout(s, cutoutRevision))));
    // Also after edits from another device were opened, which may not know this cutout
  }, [cutout, cutoutRevision, touching, state.source.cutoutRevision]);

  const backdropId = state.background.kind === "image" ? state.background.imageId : undefined;
  useEffect(() => {
    if (!backdropId) return;
    let current = true;
    loadPicture(photoUrl(backdropId, { preview: true }), PREVIEW_SIDE).then(
      (picture) => current && setBackdrop({ id: backdropId, picture }),
      () => current && setProblem("Your background picture is no longer available. Please choose another."),
    );
    return () => {
      current = false;
    };
  }, [backdropId]);

  const hasTexts = state.texts.length > 0 || tool === "text";
  useEffect(() => {
    if (!hasTexts || fontsReady) return;
    loadFonts().then(() => setFontsReady(true), () => setProblem("The text font couldn't be loaded. Please check your connection."));
  }, [hasTexts, fontsReady]);

  const onEdit = useCallback(
    (next: EditState, group?: string) =>
      setHistory((h) => change(h, fontsReady && original ? layOutTexts(next, original) : next, group)),
    [fontsReady, original],
  );
  const onEnd = useCallback(() => setHistory(endGroup), []);

  const usesCutout = state.source.removeBackground;
  const picture = usesCutout ? cutout : original;
  // While a chosen background loads, the photo shows without it
  const backdropReady = backdropId === undefined || backdrop?.id === backdropId;
  const pictures = picture && { photo: picture, original, background: backdropReady ? backdrop?.picture : undefined };
  const shown: EditState = backdropReady ? state : { ...state, background: { kind: "transparent" } };

  const saver = useRef<EditSaver>(null);
  useEffect(() => {
    if (!imageId) return;
    const next = new EditSaver(key, imageId, setProblem);
    saver.current = next;
    let current = true;
    void next.newer().then((newer) => {
      // Someone who has already started editing keeps what they see
      if (newer && current) setHistory((h) => (h.past.length === 0 ? startHistory(newer) : h));
    });
    return () => {
      current = false;
    };
  }, [key, imageId]);

  // Saves the edits and a small picture for the start screen, shortly after the last change
  const thumbRenderer = useRef<Renderer>(null);
  const saveNow = useRef(() => {});
  saveNow.current = () => {
    if (!imageId) return;
    saver.current?.save(state);
    if (!pictures) return;
    thumbRenderer.current ??= new Renderer();
    const canvas = document.createElement("canvas");
    thumbRenderer.current.render(canvas, fontsReady ? shown : { ...shown, texts: [] }, pictures, { maxSide: 320 });
    setThumb(key, canvas.toDataURL("image/webp", 0.8));
  };
  const pending = !state.source.cutoutRevision && ["uploading", "waiting", "removing"].includes(photo.status);
  const canSave = Boolean(imageId && pictures);
  useEffect(() => {
    if (!canSave) return;
    const timer = setTimeout(() => saveNow.current(), 600);
    return () => clearTimeout(timer);
  }, [state, canSave, cutout, backdrop, fontsReady]);
  useEffect(() => {
    // Phones may close a hidden page without warning
    const hide = () => document.visibilityState === "hidden" && saveNow.current();
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      saveNow.current();
    };
  }, []);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as Element).closest("textarea, input[type=text]")) return;
      const letter = e.key.toLowerCase();
      if (letter !== "z" && letter !== "y") return;
      e.preventDefault();
      setHistory(letter === "y" || e.shiftKey ? redo : undo);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  const wantsTaps = tool === "touchup" && fixMode === "tap" && usesCutout && Boolean(cutout);
  const taps = useTaps({ photoKey: key, imageId, state, onEdit, onEnd, onUndo: () => setHistory(undo), active: wantsTaps });
  // Taps only where the server can tap; otherwise Fix is the brush, as before
  const tapping = wantsTaps && taps.canTap;
  const onFixMode = (mode: FixMode) => {
    setFixMode(mode);
    if (mode !== "tap") setBrush((b) => ({ ...b, mode }));
  };
  const retake = useRef<HTMLInputElement>(null);
  // On a phone there's no room beside a gap without covering the item: the note goes under the photo
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const openFix = () => {
    onEnd();
    setTool("touchup");
    setFixMode("tap");
  };

  const openTool = (name: ToolName) => {
    onEnd();
    setTool(name);
    if (name !== "text") setSelectedText(undefined);
  };
  const turned = original && turnedSize(original, state.orient);
  const cropRatio = cropShape && turned && (cropShape * turned.height) / turned.width;
  const heading = TOOLS.find((t) => t.name === tool)?.title ?? TOOLS.find((t) => t.name === tool)?.label;
  const before = original && {
    state: { ...state, source: { ...state.source, removeBackground: false }, adjust: { brightness: 0, contrast: 0 }, texts: [] },
    pictures: { photo: original },
  };
  const showBefore = (on: boolean) => () => setComparing(on);

  return (
    <div className="h-dvh flex flex-col safe-top overflow-hidden">
      <header className="flex items-center gap-1 px-2 sm:px-4 h-14 shrink-0 bg-panel border-b">
        <a href={from ? `#/collage/${from}` : "#/"} aria-label={from ? "Back to the collage" : "All photos"} title={from ? "Back to the collage" : "All photos"} className="grid place-items-center size-11 rounded-control outline-none focus-visible:ring-2 ring-accent"><Icon name="back" /></a>
        <p className="flex-1 min-w-0 truncate text-sm text-muted">{photo.name}</p>
        {original && usesCutout && tool !== "crop" && (
          <button type="button" aria-label="Hold to see the photo before" title="Hold to see the photo before" aria-pressed={comparing}
            className={`grid place-items-center size-11 rounded-control select-none touch-none outline-none focus-visible:ring-2 ring-accent ${comparing ? "text-accent bg-accent-soft" : ""}`}
            onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setComparing(true);
            }} onPointerUp={showBefore(false)} onPointerCancel={showBefore(false)} onKeyDown={(e) => (e.key === " " || e.key === "Enter") && setComparing(true)} onKeyUp={showBefore(false)} onBlur={showBefore(false)}>
            <Icon name="compare" />
          </button>
        )}
        <IconButton icon="undo" label="Undo" disabled={history.past.length === 0} onClick={() => setHistory(undo)} />
        <IconButton icon="redo" label="Redo" disabled={history.future.length === 0} onClick={() => setHistory(redo)} />
        <Button kind="primary" className="ml-1" disabled={!pictures || !imageId} onClick={() => setSaving(true)}>Save</Button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row-reverse relative">
        {original && (
          <aside key={tool} aria-label={heading} className={`order-3 lg:order-none shrink-0 lg:w-88 max-h-[64dvh] lg:max-h-none overflow-y-auto overscroll-contain bg-panel lg:border-l rise-in ${tool === "looks" ? "border-t lg:border-t-0" : "shadow-sheet lg:shadow-none rounded-t-sheet lg:rounded-none safe-bottom"}`}>
            <div className={`max-w-xl mx-auto lg:px-6 lg:py-5 ${tool === "looks" ? "pt-3 pb-1" : "px-4 pt-2 pb-8 lg:pb-5"}`}>
              <div className={`items-center justify-between min-h-11 lg:flex ${tool === "looks" ? "hidden" : "flex"}`}>
                <h2 className="text-[19px] lg:text-[21px] font-bold">{heading}</h2>
                <Button kind="quiet" className="lg:hidden -mr-4 text-accent!" onClick={() => openTool("looks")}>Done</Button>
              </div>
              {tool === "looks" ? (
                <LooksPanel state={state} pictures={pictures} pending={pending} onEdit={onEdit} />
              ) : (
                <ToolPanel tool={tool} state={state} pending={pending} onRemoveBackground={() => retry(key)} onKeepBackground={() => keepBackground(key)} photo={original} brush={brush} onBrush={setBrush} cropShape={cropShape} onCropShape={setCropShape} selectedText={selectedText} onSelectText={setSelectedText} onEdit={onEdit} onEnd={onEnd} fix={taps.canTap ? { mode: fixMode, onMode: onFixMode, taps } : undefined} />
              )}
            </div>
          </aside>
        )}
        <main className="order-1 lg:order-none flex-1 min-w-0 min-h-0 flex relative">
          {pictures ? (
            <Stage state={comparing && before ? before.state : shown} pictures={comparing && before ? before.pictures : pictures} tool={tool} brush={brush} cropRatio={cropRatio} selectedText={selectedText} fontsReady={fontsReady} sweeping={photo.status === "removing"} onTouching={setTouching}
              tapping={tapping && !comparing} onTap={taps.tap} wholePhoto={taps.startingOver} marks={taps.marks} waiting={taps.waiting} rings={comparing ? [] : taps.rings}
              callout={taps.covered && !comparing ? { box: taps.covered, content: wide ? <CoveredNote taps={taps} onRetake={() => retake.current?.click()} /> : undefined } : undefined}
              onSelectText={(id) => {
              setSelectedText(id);
              if (id) setTool("text");
            }} onEdit={(next, group) => onEdit(backdropReady ? next : { ...next, background: state.background }, group)} />
          ) : (
            <p className="m-auto text-muted">{problem ? "" : "Opening your photo…"}</p>
          )}
        </main>
        {/* One message place, right above the panel */}
        <div className="order-2 lg:order-none lg:absolute lg:left-26 lg:right-88 lg:bottom-0 lg:z-10 lg:pointer-events-none">
          <StatusPill photo={photo} problem={problem} quietDone={taps.confirming} />
          <TapMessage taps={taps} onUseErase={() => onFixMode("erase")} />
          {!wide && <CoveredNote inline taps={taps} onRetake={() => retake.current?.click()} />}
          <ConfirmLine taps={taps} onTapItem={() => {
            openFix();
            taps.startOver();
          }} />
          <CheckCard taps={taps} onRetake={() => retake.current?.click()} onErase={() => {
            openFix();
            void taps.eraseChecks();
          }} />
        </div>
        {/* Retake: the new photo opens next to this one */}
        <input ref={retake} type="file" accept="image/*" capture="environment" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          const [newKey] = add([file]);
          if (newKey) window.location.hash = `/photo/${newKey}`;
        }} />
        <nav aria-label="Tools" className={`order-4 lg:order-none shrink-0 lg:flex lg:flex-col justify-between lg:justify-start lg:gap-1 px-1 lg:p-2 lg:w-26 bg-panel lg:border-r safe-bottom ${tool === "looks" ? "flex" : "hidden"}`}>
          {TOOLS.map(({ name, label, icon }) => (
            <button key={name} type="button" aria-pressed={tool === name} disabled={!original} onClick={() => openTool(name)} className={`${name === "looks" ? "hidden lg:flex" : "flex"} flex-col items-center justify-center gap-1 flex-auto lg:flex-none min-w-11 min-h-15 lg:min-h-16 px-1 rounded-control text-[13px] lg:text-sm font-semibold outline-none focus-visible:ring-2 ring-inset ring-accent disabled:opacity-40 ${tool === name ? "text-accent lg:bg-accent-soft" : "text-muted"}`}>
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </nav>
      </div>
      {saving && imageId && <SaveSheet photo={{ key, name: photo.name, imageId, size: original }} state={state} removing={pending} onEdit={onEdit} onClose={() => setSaving(false)} />}
    </div>
  );
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** Says what is happening to the background, in one corner so that it never hides the photo. */
/** `quietDone`: another line already follows up on the finished cutout, so "Done" isn't said twice. */
function StatusPill({ photo, problem, quietDone = false }: { photo: StudioPhoto; problem?: string; quietDone?: boolean }) {
  const { photos, finished, retry, keepBackground } = usePhotos();
  const [now, setNow] = useState(Date.now());
  const { key, status, startedAt = now } = photo;
  const recent = finished && now - finished.at < 5000;
  const ticking = status === "removing" || recent;
  useEffect(() => {
    setNow(Date.now());
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking, finished]);

  const elapsed = Math.max(0, now - startedAt);
  const ahead = photosAhead(photos, photo);
  let text = "";
  let hint = "";
  let announce = "";
  if (problem) text = problem;
  else if (status === "failed") text = photo.error ?? "Something went wrong.";
  else if (status === "uploading") text = "Uploading…";
  else if (status === "waiting") {
    // The server's count includes batch photos and the one running, so it isn't shown as a place in line
    if (photo.ahead !== undefined) text = ahead > 0 ? "Waiting for other photos…" : "Waiting…";
    else text = ahead > 0 ? `Waiting, ${ahead} ${ahead === 1 ? "photo" : "photos"} ahead` : "Waiting…";
    // With the server's queue the photo is safe also while it waits for memory
    const canLock = photo.safe && window.matchMedia("(pointer: coarse)").matches;
    hint = [photo.note, canLock && "You can lock your phone. We'll keep going."].filter(Boolean).join(" ");
  }
  else if (status === "removing") {
    announce = "Removing background";
    text = elapsed < 10_000 ? announce : `${announce} ${clock(elapsed)}`;
    if (photo.note) hint = photo.note;
    else if (elapsed >= 180_000) hint = "Taking longer than usual. You can leave this photo and come back.";
    else if (photo.safe && elapsed >= 10_000 && window.matchMedia("(pointer: coarse)").matches) hint = "You can lock your phone. We'll keep going.";
    else if (elapsed >= 30_000) hint = "You can choose a background and size now.";
  } else if (recent && finished.key === key && !quietDone) text = "Done. Check the edges.";

  const done = text !== "" && status === "ready" && !problem;
  const failed = problem !== undefined || status === "failed";
  const other = recent && finished.key !== key ? photos.find((p) => p.key === finished.key) : undefined;
  const line = "flex items-center gap-2 px-3 lg:px-4 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t";
  // One line at a time: this photo's own news first, then another photo that finished
  if (!text && !other) return null;
  return (
    <div>
      {!text && other && (
        <div role="status" className={`${line} min-h-11`}>
          <span className="truncate">{other.name} is ready.</span>
          <a href={`#/photo/${other.key}`} className={`${buttonClass("quiet")} text-sm! underline underline-offset-4 ml-auto`}>Open</a>
        </div>
      )}
      {text && (
        <div className={`${line} min-h-11 ${done ? "fade-late" : ""} ${failed ? "text-warn" : ""}`}>
          {/* The clock is hidden from screen readers, which would otherwise read it out every second */}
          {(status === "waiting" || status === "removing") && !problem && <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent animate-pulse motion-reduce:animate-none" />}
          <span aria-hidden={!failed} role={failed ? "alert" : undefined} className="flex-1 min-w-0 py-2 tabular-nums">
            <span className="font-semibold">{text}</span>
            {hint && <span className="text-muted"> {hint}</span>}
          </span>
          {!failed && <span role="status" className="sr-only">{announce || text}</span>}
          {(status === "waiting" || status === "removing") && !problem && (
            <Button className="text-sm! my-1 shrink-0 whitespace-nowrap" onClick={() => keepBackground(key)}>Stop waiting</Button>
          )}
          {status === "failed" && !problem && (
            <span className="flex flex-col sm:flex-row">
              <Button kind="quiet" className="text-sm!" onClick={() => retry(key)}>Try again</Button>
              {photo.imageId && <Button kind="quiet" className="text-sm!" onClick={() => keepBackground(key)}>Keep background</Button>}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
