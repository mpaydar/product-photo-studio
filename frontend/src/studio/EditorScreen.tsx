import { useCallback, useEffect, useRef, useState } from "react";
import { newEditState, withCutout, type EditState } from "../editor/editState";
import { turnedSize } from "../editor/geometry";
import { layOutTexts, loadFonts, Renderer, type Picture } from "../editor/render";
import { getImageUrl } from "../lib/api";
import { change, endGroup, mapHistory, redo, startHistory, undo } from "../lib/history";
import { loadEdit, photosAhead, saveEdit, usePhotos, type StudioPhoto } from "./photos";
import { loadPicture, PREVIEW_SIDE } from "./pictures";
import { SaveSheet } from "./SaveSheet";
import { Stage, type BrushSettings } from "./Stage";
import { ToolPanel } from "./ToolPanel";
import { TOOLS, type ToolName } from "./tools";
import { Button, buttonClass, Icon, IconButton } from "./ui";

const isWide = () => window.matchMedia("(min-width: 1024px)").matches;

export function EditorScreen({ photo }: { photo: StudioPhoto }) {
  const { retry, keepBackground, setThumb } = usePhotos();
  const [history, setHistory] = useState(() =>
    startHistory<EditState>(
      loadEdit(photo.key) ?? { ...newEditState(), background: { kind: "color", color: "#ffffff" } },
    ),
  );
  const state = history.present;
  const [original, setOriginal] = useState<Picture>();
  const [cutout, setCutout] = useState<Picture>();
  const [backdrop, setBackdrop] = useState<{ id: string; picture: Picture }>();
  const [problem, setProblem] = useState<string>();
  const [fontsReady, setFontsReady] = useState(false);
  const [tool, setTool] = useState<ToolName | null>(() => (isWide() ? "background" : null));
  const [brush, setBrush] = useState<BrushSettings>({ mode: "erase", size: 36 });
  const [cropShape, setCropShape] = useState<number>();
  const [selectedText, setSelectedText] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [touching, setTouching] = useState(false);
  const { key, imageId, file, cutoutRevision } = photo;

  // The picked file shows at once; after a reload the photo comes from the server
  const source = file ?? (imageId ? getImageUrl({ image_id: imageId }) : undefined);
  useEffect(() => {
    if (!source) return;
    let current = true;
    loadPicture(source, PREVIEW_SIDE).then((p) => current && setOriginal(p), (err: Error) => current && setProblem(err.message));
    return () => {
      current = false;
    };
  }, [source]);

  useEffect(() => {
    if (!imageId || !cutoutRevision) return;
    let current = true;
    loadPicture(getImageUrl({ image_id: imageId, version_revisions: { nobg: cutoutRevision } }, "nobg"), PREVIEW_SIDE).then(
      (picture) => current && setCutout(picture),
      (err: Error) => current && setProblem(err.message),
    );
    return () => {
      current = false;
    };
  }, [imageId, cutoutRevision]);

  // Waits for the finger to lift, because a drag in progress would put the old photo back
  useEffect(() => {
    if (!cutout || !cutoutRevision || touching) return;
    // Not an edit of its own, so undo never brings the background back by surprise
    setHistory((h) => mapHistory(h, (s) => (s.source.cutoutRevision === cutoutRevision ? s : withCutout(s, cutoutRevision))));
  }, [cutout, cutoutRevision, touching]);

  const backdropId = state.background.kind === "image" ? state.background.imageId : undefined;
  useEffect(() => {
    if (!backdropId) return;
    let current = true;
    loadPicture(getImageUrl({ image_id: backdropId }), PREVIEW_SIDE).then(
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

  // Saves the edits and a small picture for the start screen, shortly after the last change
  const thumbRenderer = useRef<Renderer>(null);
  const saveNow = useRef(() => {});
  saveNow.current = () => {
    if (!imageId) return;
    saveEdit(key, state);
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

  const openTool = (name: ToolName) => {
    onEnd();
    // On a phone, tapping the open tool closes it to give the photo more room
    setTool((t) => (t === name && !isWide() ? null : name));
    if (name !== "text") setSelectedText(undefined);
  };
  const turned = original && turnedSize(original, state.orient);
  const cropRatio = cropShape && turned && (cropShape * turned.height) / turned.width;
  const heading = TOOLS.find((t) => t.name === tool)?.label;

  return (
    <div className="h-dvh flex flex-col safe-top overflow-hidden">
      <header className="flex items-center gap-1 px-2 sm:px-4 h-14 shrink-0 bg-panel border-b">
        <a href="#/" aria-label="All photos" title="All photos" className="grid place-items-center size-11 rounded-control outline-none focus-visible:ring-2 ring-accent"><Icon name="back" /></a>
        <p className="flex-1 min-w-0 truncate text-sm text-muted">{photo.name}</p>
        <IconButton icon="undo" label="Undo" disabled={history.past.length === 0} onClick={() => setHistory(undo)} />
        <IconButton icon="redo" label="Redo" disabled={history.future.length === 0} onClick={() => setHistory(redo)} />
        <Button kind="primary" className="ml-1" disabled={!pictures || !imageId} onClick={() => setSaving(true)}>Save</Button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row-reverse">
        {tool && original && (
          <aside aria-label={heading} className="order-2 lg:order-none shrink-0 max-h-[42dvh] lg:max-h-none lg:w-80 overflow-y-auto overscroll-contain bg-panel border-t lg:border-t-0 lg:border-l">
            <div className="max-w-xl mx-auto px-4 pt-2 pb-4 lg:py-6">
              <div className="flex items-center justify-between min-h-11">
                <h2 className="font-semibold">{heading}</h2>
                <Button kind="quiet" className="lg:hidden -mr-4 text-accent" onClick={() => openTool(tool)}>Done</Button>
              </div>
              <ToolPanel tool={tool} state={state} pending={pending} onRemoveBackground={() => retry(key)} onKeepBackground={() => keepBackground(key)} photo={original} brush={brush} onBrush={setBrush} cropShape={cropShape} onCropShape={setCropShape} selectedText={selectedText} onSelectText={setSelectedText} onEdit={onEdit} onEnd={onEnd} />
            </div>
          </aside>
        )}
        <main className="order-1 lg:order-none flex-1 min-w-0 min-h-0 flex relative">
          {pictures ? (
            <Stage state={shown} pictures={pictures} tool={tool} brush={brush} cropRatio={cropRatio} selectedText={selectedText} fontsReady={fontsReady} sweeping={photo.status === "removing"} onTouching={setTouching} onSelectText={(id) => {
              setSelectedText(id);
              if (id) setTool("text");
            }} onEdit={(next, group) => onEdit(backdropReady ? next : { ...next, background: state.background }, group)} />
          ) : (
            <p className="m-auto text-muted">{problem ? "" : "Opening your photo…"}</p>
          )}
          <StatusPill photo={photo} problem={problem} />
        </main>
        <nav aria-label="Tools" className="order-3 lg:order-none shrink-0 flex lg:flex-col justify-between lg:justify-start lg:gap-1 px-1 lg:p-2 lg:w-24 bg-panel border-t lg:border-t-0 lg:border-r safe-bottom">
          {TOOLS.map(({ name, label, icon }) => (
            <button key={name} type="button" aria-pressed={tool === name} disabled={!original} onClick={() => openTool(name)} className={`flex flex-col items-center justify-center gap-1 flex-auto lg:flex-none min-w-11 min-h-14 lg:min-h-16 px-1 rounded-control text-[13px] font-medium outline-none focus-visible:ring-2 ring-inset ring-accent disabled:opacity-40 ${tool === name ? "text-accent lg:bg-accent-soft" : "text-muted"}`}>
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </nav>
      </div>
      {saving && imageId && <SaveSheet photo={{ key, name: photo.name, imageId }} state={state} removing={pending} onEdit={onEdit} onClose={() => setSaving(false)} />}
    </div>
  );
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** Says what is happening to the background, in one corner so that it never hides the photo. */
function StatusPill({ photo, problem }: { photo: StudioPhoto; problem?: string }) {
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
  else if (status === "waiting") text = ahead > 0 ? `Waiting, ${ahead} ${ahead === 1 ? "photo" : "photos"} ahead` : "Waiting…";
  else if (status === "removing") {
    announce = "Removing background";
    text = elapsed < 10_000 ? announce : `${announce} ${clock(elapsed)}`;
    if (photo.offline) hint = "Connection lost. Checking again…";
    else if (elapsed >= 180_000) hint = "Taking longer than usual. You can leave this photo and come back.";
    else if (elapsed >= 30_000) hint = "You can choose a background and size now.";
  } else if (recent && finished.key === key) text = "Done. Check the edges.";

  const failed = problem !== undefined || status === "failed";
  const other = recent && finished.key !== key ? photos.find((p) => p.key === finished.key) : undefined;
  const pill = "flex flex-wrap items-center gap-x-3 rounded-control border shadow-sm pl-3.5 text-sm pointer-events-auto max-w-full";
  return (
    <div className="absolute left-2 bottom-2 right-28 flex flex-col items-start gap-2 pointer-events-none">
      {other && (
        <div role="status" className={`${pill} bg-panel`}>
          <span className="truncate max-w-48">{other.name} is ready.</span>
          <a href={`#/photo/${other.key}`} className={`${buttonClass("quiet")} text-accent`}>Open</a>
        </div>
      )}
      {text && (
        <div className={`${pill} min-h-11 ${failed ? "bg-warn-soft text-warn" : "bg-panel"}`}>
          {/* The clock is hidden from screen readers, which would otherwise read it out every second */}
          <span aria-hidden={!failed} role={failed ? "alert" : undefined} className="py-2 pr-3.5 tabular-nums">
            {text}
            {hint && <span className="block text-muted">{hint}</span>}
          </span>
          {!failed && <span role="status" className="sr-only">{announce || text}</span>}
          {(status === "waiting" || status === "removing") && !problem && (
            <Button kind="quiet" className="text-sm!" onClick={() => keepBackground(key)}>Stop</Button>
          )}
          {status === "failed" && !problem && (
            <span className="flex">
              <Button kind="quiet" className="text-sm! pl-0!" onClick={() => retry(key)}>Try again</Button>
              {photo.imageId && <Button kind="quiet" className="text-sm!" onClick={() => keepBackground(key)}>Keep background</Button>}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
