import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { edit, MAX_COVERS, withCutout, type Rect } from "../editor/editState";
import { outputToPhoto } from "../editor/geometry";
import { FONT_FAMILY, loadFonts, type Picture } from "../editor/render";
import { change, endGroup, mapHistory, redo, startHistory, undo, type History } from "../lib/history";
import { usePhotos, type StudioPhoto } from "../studio/photos";
import { loadPicture, PREVIEW_SIDE } from "../studio/pictures";
import { photoUrl } from "../studio/server";
import { LOOKS } from "../editor/looks";
import { Button, buttonClass, Chip, Icon, IconButton, Switch } from "../studio/ui";
import { SHAPES, suggest, TEMPLATES, type Shape } from "./arrange";
import { arrange, designOf, LABEL_SIZE, newCollage, placeLabels, setPhotoShapes, setTextMeasure } from "./build";
import { useCollages } from "./collages";
import { OFFERED_COVERS, type Layer, type PictureState } from "./pictureState";
import { CollageRenderer, exportCollage, type CollagePictures } from "./render";

const LABELS = ["Front", "Back", "Ports", "Works", "Included", "Scratch", "Dent", "Crack", "Broken"];
const EMOJI = /\p{Extended_Pictographic}/u;

type Mode = "label" | "cover" | "move" | undefined;

/** Opens a collage, or makes it as soon as its photos are uploaded. */
export function CollageRoute({ collageKey }: { collageKey: string }) {
  const saved = useCollages((s) => s.collages.find((c) => c.key === collageKey));
  const { update } = useCollages();
  const { photos } = usePhotos();
  const pending = saved?.pending;
  const chosen = pending?.flatMap((key) => photos.filter((p) => p.key === key)) ?? [];
  const ready = chosen.filter((p) => p.imageId && p.width && p.height);
  useEffect(() => {
    if (!pending || saved?.picture || ready.length !== chosen.length || ready.length < 2) return;
    update(collageKey, newCollage(ready.map((p) => ({
      key: p.key, imageId: p.imageId!, width: p.width!, height: p.height!, cutoutRevision: p.cutoutRevision ?? null, editRevision: 0,
      screenshot: looksLikeScreenshot(p),
    }))));
  });
  if (!saved) return <p className="p-6">This collage is no longer available. <a href="#/" className="underline">All photos</a></p>;
  if (!saved.picture) {
    const failed = chosen.length < (pending?.length ?? 0) || chosen.some((p) => p.status === "failed" && !p.imageId);
    return (
      <div className="h-dvh grid place-items-center p-6 text-center">
        <div className="space-y-3">
          <p className="font-semibold text-lg">{failed ? "Some photos couldn't be added." : "Adding your photos…"}</p>
          <p className="text-muted">{ready.length} of {pending?.length ?? 0} ready</p>
          <a href="#/" className="inline-block underline min-h-11 py-3">All photos</a>
        </div>
      </div>
    );
  }
  return <CollageScreen collageKey={collageKey} start={saved.picture} />;
}

/** A PNG is most likely a screenshot; the seller can change that with one tap. */
const looksLikeScreenshot = (p: StudioPhoto) => /\.png$/i.test(p.name) || p.file?.type === "image/png";

function CollageScreen({ collageKey, start }: { collageKey: string; start: PictureState }) {
  const { update, setThumb } = useCollages();
  const { photos, retry } = usePhotos();
  const [history, setHistory] = useState<History<PictureState>>(() => startHistory(start));
  const picture = history.present;
  const design = designOf(picture);
  const [selected, setSelected] = useState<string>();
  const [mode, setMode] = useState<Mode>();
  const [tab, setTab] = useState<"layout" | "look" | "labels">("layout");
  const [ownWords, setOwnWords] = useState("");
  // Said once, after more photos were chosen than a collage holds
  const [problem, setProblem] = useState<string | undefined>(() => {
    const note = sessionStorage.getItem("studio.collageNote") ?? undefined;
    sessionStorage.removeItem("studio.collageNote");
    return note;
  });
  const [fontsReady, setFontsReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const renderer = useMemo(() => new CollageRenderer(), []);
  const [view, setView] = useState({ width: 300, height: 300 });

  const photoOf = (layer: Layer): StudioPhoto | undefined => photos.find((p) => p.key === design.photoKeys[layer.id]);
  const sizes = Object.fromEntries(picture.layers.map((l) => {
    const p = photoOf(l);
    return [l.id, { width: p?.width ?? 1000, height: p?.height ?? 1000 }];
  }));

  setPhotoShapes(Object.fromEntries(picture.layers.map((l) => {
    const { width, height } = sizes[l.id];
    const turned = l.edit.orient.rotate % 180 ? height / width : width / height;
    return [l.id, (turned * l.edit.crop.width) / l.edit.crop.height];
  })));
  const commit = (next: PictureState, group?: string) => setHistory((h) => change(h, next, group));

  // Saved as it changes, in this browser
  useEffect(() => update(collageKey, picture), [collageKey, picture, update]);

  useEffect(() => {
    void loadFonts().then(() => {
      const ctx = document.createElement("canvas").getContext("2d")!;
      setTextMeasure((text, size) => {
        ctx.font = `700 ${size}px "${FONT_FAMILY}"`;
        return ctx.measureText(text).width;
      });
      setFontsReady(true);
      setHistory((h) => mapHistory(h, placeLabels));
    }, () => setFontsReady(true));
  }, []);

  // A cutout that arrives is used by the layers that want it, without an undo step
  useEffect(() => {
    setHistory((h) => mapHistory(h, (p) => {
      let changed = false;
      const layers = p.layers.map((l) => {
        const revision = photos.find((ph) => ph.key === designOf(p).photoKeys[l.id])?.cutoutRevision;
        if (!revision || l.edit.source.cutoutRevision === revision) return l;
        changed = true;
        const removeBackground = l.edit.source.removeBackground || (p.kind === "group" && l.kind === "photo" && l.edit.source.cutoutRevision === null);
        return { ...l, edit: edit(withCutout(l.edit, revision), { source: { ...l.edit.source, cutoutRevision: revision, removeBackground } }) };
      });
      return changed ? { ...p, layers } : p;
    }));
  }, [photos]);

  // Pictures: previews, except screenshots, which stay sharp from their full file
  const [loaded, setLoaded] = useState<Record<string, Picture>>({});
  const urls = picture.layers.map((l) => {
    const cut = l.edit.source.removeBackground && l.edit.source.cutoutRevision;
    return { id: l.id, url: photoUrl(l.photo.imageId, { revision: cut ? l.edit.source.cutoutRevision : null, preview: l.kind !== "screenshot" }), size: sizes[l.id] };
  });
  const urlKey = urls.map((u) => u.url).join("|");
  useEffect(() => {
    let current = true;
    for (const { url, size } of urls) {
      if (loaded[url]) continue;
      loadPicture(url, url.includes("size=preview") ? PREVIEW_SIDE : Infinity, size).then(
        (p) => current && setLoaded((l) => ({ ...l, [url]: p })),
        (err: Error) => current && setProblem(err.message),
      );
    }
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKey]);
  const pictures: CollagePictures = { layers: Object.fromEntries(urls.flatMap((u) => (loaded[u.url] ? [[u.id, { photo: loaded[u.url] }]] : []))) };

  // The canvas fits the space, at the screen's own pixel density
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setView({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const out = picture.output;
  const scale = Math.min(view.width / out.width, view.height / out.height);
  const shown = { width: Math.max(1, Math.floor(out.width * scale)), height: Math.max(1, Math.floor(out.height * scale)) };

  useEffect(() => {
    if (!canvas.current || !fontsReady) return;
    const frame = requestAnimationFrame(() => {
      try {
        renderer.render(canvas.current!, picture, pictures, { maxSide: Math.max(shown.width, shown.height) * devicePixelRatio });
      } catch (err) {
        setProblem((err as Error).message);
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  // Small picture for the start screen
  useEffect(() => {
    const timer = setTimeout(() => {
      if (canvas.current && Object.keys(pictures.layers).length === picture.layers.length) setThumb(collageKey, canvas.current.toDataURL("image/webp", 0.6));
    }, 800);
    return () => clearTimeout(timer);
  });

  const layer = picture.layers.find((l) => l.id === selected);
  const setLayer = (id: string, change: (l: Layer) => Layer, group?: string) =>
    commit(placeLabels({ ...picture, layers: picture.layers.map((l) => (l.id === id ? change(l) : l)) }), group);

  // ---- Touch ----
  const drag = useRef<{ id?: string; start: { x: number; y: number }; moved: boolean; frame?: Rect; label?: boolean; cover?: Rect } | undefined>(undefined);
  const toCollage = (e: ReactPointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const inside = (p: { x: number; y: number }, b: Rect) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
  const hit = (p: { x: number; y: number }) => {
    // Labels are on top, then layers from the top down
    const labelled = [...picture.layers].reverse().find((l) => l.label && inside(p, l.label.box));
    if (labelled) return { id: labelled.id, label: true };
    const found = [...picture.layers].reverse().find((l) => inside(p, l.frame));
    return found && { id: found.id, label: false };
  };
  const onDown = (e: ReactPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toCollage(e);
    if (mode === "cover" && layer) {
      drag.current = { id: layer.id, start: p, moved: false, cover: { x: p.x, y: p.y, width: 0, height: 0 } };
      return;
    }
    const h = hit(p);
    drag.current = { id: h?.id, start: p, moved: false, label: h?.label, frame: h && picture.layers.find((l) => l.id === h.id)!.frame };
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d?.id) return;
    const p = toCollage(e);
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    if (!d.moved && Math.hypot(dx * shown.width, dy * shown.height) < 6) return;
    d.moved = true;
    if (d.cover) {
      d.cover = { x: Math.min(p.x, d.start.x), y: Math.min(p.y, d.start.y), width: Math.abs(dx), height: Math.abs(dy) };
      setGhost(d.cover);
      return;
    }
    if (picture.kind === "group" && d.frame) {
      const f = d.frame;
      if (d.label) {
        const l = picture.layers.find((x) => x.id === d.id)!;
        const next = { ...picture, design: { ...design, placed: [...new Set([...design.placed, d.id])] }, layers: picture.layers.map((x) => x.id === d.id && x.label ? { ...x, label: { ...x.label, corner: "free" as const, box: { ...l.label!.box, x: dragStartBox.current!.x + dx, y: dragStartBox.current!.y + dy } } } : x) };
        commit(placeLabels(next), `label-${d.id}`);
      } else {
        setLayer(d.id, (l) => ({ ...l, frame: { ...f, x: Math.min(Math.max(f.x + dx, -f.width / 2), 1 - f.width / 2), y: Math.min(Math.max(f.y + dy, -f.height / 2), 1 - f.height / 2) } }), `move-${d.id}`);
      }
    }
  };
  const dragStartBox = useRef<Rect | undefined>(undefined);
  const [ghost, setGhost] = useState<Rect>();
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = undefined;
    setGhost(undefined);
    setHistory(endGroup);
    if (!d) return;
    const p = toCollage(e);
    if (d.cover && d.moved && layer) return addCover(layer, d.cover);
    if (!d.moved) {
      // Move: tap where the selected photo should go
      if (mode === "move" && layer && picture.kind === "layout") {
        const target = hit(p);
        if (target && target.id !== layer.id) swap(layer.id, target.id);
        setMode(undefined);
        return;
      }
      setSelected(d.id);
      if (mode !== "cover") setMode(undefined);
      return;
    }
    // Dragging a photo onto another frame swaps them
    if (picture.kind === "layout" && d.id && !d.label) {
      const target = hit(p);
      if (target && target.id !== d.id) swap(d.id, target.id);
    }
  };
  useEffect(() => {
    const l = picture.layers.find((x) => x.id === drag.current?.id);
    dragStartBox.current = l?.label?.box;
  });

  const swap = (a: string, b: string) => {
    const la = picture.layers.find((l) => l.id === a)!;
    const lb = picture.layers.find((l) => l.id === b)!;
    const swapped = { ...picture, layers: picture.layers.map((l) => (l.id === a ? { ...l, frame: lb.frame } : l.id === b ? { ...l, frame: la.frame } : l)) };
    commit(arrange(reorder(swapped, a, b), sizes, { template: design.template }));
  };
  // The first layer is the main photo, so swapping also swaps their places in the list
  const reorder = (p: PictureState, a: string, b: string): PictureState => {
    const ia = p.layers.findIndex((l) => l.id === a);
    const ib = p.layers.findIndex((l) => l.id === b);
    const layers = [...p.layers];
    [layers[ia], layers[ib]] = [layers[ib], layers[ia]];
    return { ...p, layers };
  };

  const addCover = (l: Layer, r: Rect) => {
    const pics = pictures.layers[l.id];
    if (!pics) return;
    const { place } = renderer.placeOf(l, pics, out);
    const toPhoto = (x: number, y: number) => outputToPhoto({ x: x * out.width, y: y * out.height }, place, l.edit);
    const a = toPhoto(r.x, r.y);
    const b = toPhoto(r.x + r.width, r.y + r.height);
    const cover = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), color: "#14161a" as const };
    const covers = [...(l.edit.covers ?? []), cover];
    if (covers.length > OFFERED_COVERS) return setProblem(`A photo can have up to ${OFFERED_COVERS} covers.`);
    setLayer(l.id, (x) => ({ ...x, edit: edit(x.edit, { covers: covers.slice(0, MAX_COVERS) }) }));
  };

  const setLabel = (text: string | null) => {
    if (!layer) return;
    if (text && EMOJI.test(text)) return setProblem("Emoji can't be used in labels.");
    setLayer(layer.id, (l) => ({ ...l, label: text ? { text, lines: [text], corner: l.label?.corner ?? "bottom-left", box: l.label?.box ?? { x: 0, y: 0, width: 0, height: 0 }, size: LABEL_SIZE } : null }));
    setMode(undefined);
    setOwnWords("");
  };

  const setCut = (l: Layer, on: boolean) => {
    const photo = photoOf(l);
    if (on && !l.edit.source.cutoutRevision && photo) retry(photo.key);
    setLayer(l.id, (x) => ({ ...x, edit: edit(x.edit, { source: { ...x.edit.source, removeBackground: on && x.edit.source.cutoutRevision !== null } }) }));
    if (on && !l.edit.source.cutoutRevision) pendingCut.current.add(l.id);
  };
  const pendingCut = useRef(new Set<string>());
  // A photo set to Cut out uses its cutout as soon as it arrives
  useEffect(() => {
    for (const id of pendingCut.current) {
      const l = picture.layers.find((x) => x.id === id);
      if (l?.edit.source.cutoutRevision) {
        pendingCut.current.delete(id);
        setHistory((h) => mapHistory(h, (p) => ({ ...p, layers: p.layers.map((x) => (x.id === id ? { ...x, edit: edit(x.edit, { source: { ...x.edit.source, removeBackground: true } }) } : x)) })));
      }
    }
  });

  const removing = picture.layers.filter((l) => {
    const p = photoOf(l);
    return pendingCut.current.has(l.id) || (picture.kind === "group" && l.kind === "photo" && !l.edit.source.cutoutRevision && p && (p.status === "waiting" || p.status === "removing"));
  });
  /** A photo set to Cut out whose cutout isn't there yet. */
  const waitingFor = (l: Layer) => removing.includes(l);
  const failedCut = (l: Layer) => (l.edit.source.removeBackground || pendingCut.current.has(l.id)) && !l.edit.source.cutoutRevision && photoOf(l)?.status === "failed";
  const wanting = picture.layers.filter((l) => l.edit.source.removeBackground || pendingCut.current.has(l.id) || (picture.kind === "group" && l.kind === "photo"));

  const save = async () => {
    try {
      const blob = await exportCollage(picture, pictures, "jpg");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "collage.jpg";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (err) {
      setProblem((err as Error).message);
    }
  };

  const shapes = picture.layers.map((l) => (sizes[l.id].width / sizes[l.id].height));
  const offered = picture.kind === "layout" ? suggest(shapes, design.shape, { inset: true }) : [];
  const covered = layer?.edit.covers?.length ?? 0;

  const message = problem
    ?? (mode === "cover" ? "Drag across what to hide." : mode === "move" ? "Tap the frame where this photo should go." : undefined)
    ?? (removing.length > 0 ? `Removing backgrounds, ${wanting.length - removing.length} of ${wanting.length} done` : undefined);
  const allCut = picture.layers.filter((l) => l.kind === "photo").every((l) => l.edit.source.removeBackground || pendingCut.current.has(l.id));
  const look = LOOKS.find((l) => JSON.stringify(l.changes.background) === JSON.stringify(picture.background) && JSON.stringify(l.changes.shadow) === JSON.stringify(picture.shadow));

  const kindRow = (
    <div className="flex items-center gap-2">
      <div role="group" aria-label="Kind" className="flex rounded-control border p-0.5 shrink-0">
        {(["layout", "group"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={picture.kind === k} className={`min-h-11 px-4 rounded-[calc(var(--radius-control)-2px)] font-semibold ${picture.kind === k ? "bg-accent text-accent-ink" : ""}`}
            onClick={() => commit(k === "group" ? toGroup(picture) : arrange(picture, sizes, { kind: "layout" }))}>
            {k === "layout" ? "Layout" : "Group"}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Shape" className="flex ml-auto">
        {(Object.keys(SHAPES) as Shape[]).map((sh) => (
          <button key={sh} type="button" aria-pressed={design.shape === sh} title={SHAPES[sh].name} aria-label={SHAPES[sh].name}
            className={`grid place-items-center size-11 rounded-control ${design.shape === sh ? "text-accent bg-accent-soft" : "text-muted"}`}
            onClick={() => commit(arrange(picture, sizes, { shape: sh }))}>
            <span aria-hidden className="block border-2 border-current rounded-[3px]" style={{ width: SHAPES[sh].width / 75, height: SHAPES[sh].height / 75 }} />
          </button>
        ))}
      </div>
    </div>
  );

  const layoutsRow = picture.kind === "layout" && (
    <LayoutChoices picture={picture} sizes={sizes} pictures={pictures} offered={offered.map((o) => o.template.id)} current={design.template}
      onChoose={(id) => commit(arrange(picture, sizes, { template: id }))} />
  );

  const lookRow = (
    <div className="space-y-2">
      <ul className="flex gap-2 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 lg:grid lg:grid-cols-3 lg:overflow-visible">
        {LOOKS.filter((l) => l.id !== "ebay").map((l) => (
          <li key={l.id} className="shrink-0 w-21 lg:w-auto">
            <button type="button" aria-pressed={l === look} onClick={() => commit({ ...picture, background: l.changes.background, shadow: l.changes.shadow })}
              className="block w-full rounded-control outline-none focus-visible:ring-2 ring-accent ring-offset-2">
              <span className={`block aspect-[4/3] rounded-control border ${l === look ? "ring-[3px] ring-accent" : ""}`} style={{ background: swatch(l.changes.background) }} />
              <span className={`block mt-1 text-[13px] font-semibold whitespace-nowrap ${l === look ? "text-accent" : ""}`}>{l.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <Switch label="Remove backgrounds" checked={allCut} onChange={(on) => { for (const l of picture.layers) if (l.kind === "photo") setCut(l, on); }} />
    </div>
  );

  const labelsRow = (
    <div role="group" aria-label="Label style" className="flex gap-2">
      {(["plain", "highlight"] as const).map((st) => (
        <button key={st} type="button" aria-pressed={picture.labels.style === st} onClick={() => commit({ ...picture, labels: { style: st } })}
          className={`flex-1 min-h-11 rounded-control border font-semibold flex items-center justify-center gap-2 ${picture.labels.style === st ? "border-accent ring-2 ring-accent" : ""}`}>
          <span className={`px-2 py-0.5 text-sm font-bold ${st === "plain" ? "bg-white text-ink border rounded-md" : "bg-[#c62828] text-white rounded-full"}`}>Scratch</span>
          {st === "plain" ? "Plain" : "Highlight"}
        </button>
      ))}
    </div>
  );

  const photoBar = layer && (
    <section aria-label="Selected photo" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{layer.kind === "screenshot" ? "Screenshot" : "Photo"} {picture.layers.indexOf(layer) + 1}</h2>
        <Button kind="quiet" onClick={() => { setSelected(undefined); setMode(undefined); }}>Done</Button>
      </div>
      {mode === "label" ? (
        <div className="space-y-2">
          <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 lg:flex-wrap">
            {LABELS.map((t) => <Chip key={t} className="shrink-0" active={layer.label?.text === t} onClick={() => setLabel(t)}>{t}</Chip>)}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (ownWords.trim()) setLabel(ownWords.trim()); }}>
            <input value={ownWords} maxLength={24} onChange={(e) => setOwnWords(e.target.value)} placeholder="Own words" aria-label="Own words, up to 24 characters"
              className="flex-1 min-w-0 min-h-11 rounded-control border px-3" />
            <Button type="submit">Use</Button>
            {layer.label && <Button kind="quiet" onClick={() => setLabel(null)}>Remove</Button>}
          </form>
        </div>
      ) : (
        <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 lg:flex-wrap">
          {photoOf(layer) && <a href={`#/photo/${photoOf(layer)!.key}?from=${collageKey}`} className={`${buttonClass("plain")} shrink-0`}>Edit</a>}
          {layer.kind === "photo" && (
            <Chip className="shrink-0" active={layer.edit.source.removeBackground || pendingCut.current.has(layer.id)}
              onClick={() => setCut(layer, !(layer.edit.source.removeBackground || pendingCut.current.has(layer.id)))}>
              {layer.edit.source.removeBackground || pendingCut.current.has(layer.id) ? "Cut out" : "Whole"}
            </Chip>
          )}
          {failedCut(layer) && <Chip className="shrink-0" active={false} onClick={() => retry(photoOf(layer)!.key)}>Try again</Chip>}
          <Chip className="shrink-0" active={!!layer.label} onClick={() => setMode("label")}>Label</Chip>
          <Chip className="shrink-0" active={mode === "cover"} onClick={() => setMode(mode === "cover" ? undefined : "cover")}>Cover{covered ? ` (${covered})` : ""}</Chip>
          {covered > 0 && <Chip className="shrink-0" active={false} onClick={() => setLayer(layer.id, (l) => ({ ...l, edit: edit(l.edit, { covers: (l.edit.covers ?? []).slice(0, -1) }) }))}>Undo cover</Chip>}
          {picture.kind === "layout" ? (
            <>
              <Chip className="shrink-0" active={mode === "move"} onClick={() => setMode(mode === "move" ? undefined : "move")}>Move</Chip>
              {picture.layers[0].id !== layer.id && <Chip className="shrink-0" active={false} onClick={() => swap(layer.id, picture.layers[0].id)}>Make main</Chip>}
            </>
          ) : (
            <>
              <Chip className="shrink-0" active={false} onClick={() => setLayer(layer.id, (l) => resize(l, 1.1))}>Larger</Chip>
              <Chip className="shrink-0" active={false} onClick={() => setLayer(layer.id, (l) => resize(l, 1 / 1.1))}>Smaller</Chip>
              <Chip className="shrink-0" active={false} onClick={() => commit(placeLabels({ ...picture, layers: [...picture.layers.filter((l) => l.id !== layer.id), layer] }))}>Bring forward</Chip>
              <Chip className="shrink-0" active={false} onClick={() => commit(placeLabels({ ...picture, layers: [layer, ...picture.layers.filter((l) => l.id !== layer.id)] }))}>Send back</Chip>
            </>
          )}
          <Chip className="shrink-0" active={layer.kind === "screenshot"} onClick={() => setLayer(layer.id, (l) => ({ ...l, kind: l.kind === "screenshot" ? "photo" : "screenshot", edit: edit(l.edit, { source: { ...l.edit.source, removeBackground: false }, adjust: { brightness: 0, contrast: 0 } }) }))}>Screenshot</Chip>
          {picture.layers.length > 2 && <Chip className="shrink-0" active={false} onClick={() => { commit(arrange({ ...picture, layers: picture.layers.filter((l) => l.id !== layer.id) }, sizes)); setSelected(undefined); }}>Remove</Chip>}
        </div>
      )}
    </section>
  );

  const strip = (
    <ul aria-label="Photos in this collage" className={`flex gap-2 justify-center px-3 pb-2 ${picture.kind === "group" ? "" : "max-lg:hidden"}`}>
      {picture.layers.map((l, i) => (
        <li key={l.id}>
          <button type="button" aria-pressed={selected === l.id} aria-label={`Select ${l.kind === "screenshot" ? "screenshot" : "photo"} ${i + 1}`}
            onClick={() => { setSelected(l.id); setMode(undefined); }}
            className={`block size-11 lg:size-14 rounded-control overflow-hidden border bg-panel ${selected === l.id ? "ring-[3px] ring-accent" : ""}`}>
            <img src={photoUrl(l.photo.imageId, { revision: l.edit.source.removeBackground ? l.edit.source.cutoutRevision : null, preview: true })} alt="" className="size-full object-contain" />
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="h-dvh flex flex-col safe-top overflow-hidden bg-canvas">
      <header className="flex items-center gap-1 px-2 sm:px-4 h-14 shrink-0 bg-panel border-b">
        <a href="#/" aria-label="All photos" title="All photos" className="grid place-items-center size-11 rounded-control"><Icon name="back" /></a>
        <p className="flex-1 min-w-0 truncate font-semibold">Collage</p>
        <IconButton icon="undo" label="Undo" disabled={history.past.length === 0} onClick={() => setHistory(undo)} />
        <IconButton icon="redo" label="Redo" disabled={history.future.length === 0} onClick={() => setHistory(redo)} />
        <Button kind="primary" className="ml-1" disabled={Object.keys(pictures.layers).length < picture.layers.length} onClick={() => void save()}>Save</Button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div className="flex-1 min-h-0 flex flex-col">
          <div ref={box} className="flex-1 min-h-0 grid place-items-center p-3 relative">
            <div className="relative" style={shown}>
              <canvas
                ref={canvas} data-collage aria-label="Your collage" role="img"
                className="block size-full shadow-float touch-none select-none" style={shown}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (drag.current = undefined)}
              />
              {layer && (
                <div aria-hidden className="absolute pointer-events-none outline-2 outline-accent outline-offset-2 rounded-sm"
                  style={{ left: layer.frame.x * shown.width, top: layer.frame.y * shown.height, width: layer.frame.width * shown.width, height: layer.frame.height * shown.height }} />
              )}
              {picture.layers.filter((l) => waitingFor(l)).map((l) => (
                <div key={l.id} aria-hidden className="absolute pointer-events-none overflow-hidden sweep"
                  style={{ left: l.frame.x * shown.width, top: l.frame.y * shown.height, width: l.frame.width * shown.width, height: l.frame.height * shown.height }} />
              ))}
              {ghost && (
                <div aria-hidden className="absolute pointer-events-none bg-ink/80"
                  style={{ left: ghost.x * shown.width, top: ghost.y * shown.height, width: ghost.width * shown.width, height: ghost.height * shown.height }} />
              )}
            </div>
          </div>
          {strip}
          <p role="status" className={`px-4 min-h-6 pb-1 text-sm text-center ${problem ? "text-warn" : "text-muted"} ${message ? "" : "max-lg:hidden"}`}>
            {message}
            {problem && <button type="button" className="ml-2 underline min-h-11" onClick={() => setProblem(undefined)}>OK</button>}
          </p>
        </div>

        <aside className="shrink-0 bg-panel border-t lg:border-t-0 lg:border-l lg:w-96 lg:overflow-y-auto p-3 lg:p-5 space-y-4">
          {layer ? photoBar : (
            <>
              <div className={tab === "layout" ? "space-y-3" : "max-lg:hidden space-y-3"}>
                <h2 className="max-lg:hidden font-semibold">Layout</h2>
                {kindRow}
                {layoutsRow}
              </div>
              <div className={tab === "look" ? "space-y-2" : "max-lg:hidden space-y-2"}>
                <h2 className="max-lg:hidden font-semibold">Look</h2>
                {lookRow}
              </div>
              <div className={tab === "labels" ? "space-y-2" : "max-lg:hidden space-y-2"}>
                <h2 className="max-lg:hidden font-semibold">Labels</h2>
                {labelsRow}
                <p className="text-sm text-muted">Tap a photo to give it a label.</p>
              </div>
            </>
          )}
        </aside>
        {!layer && (
          <nav aria-label="Tools" className="lg:hidden flex shrink-0 bg-panel safe-bottom px-1">
            {([["layout", "Layout", "crop"], ["look", "Look", "looks"], ["labels", "Labels", "text"]] as const).map(([t, label, icon]) => (
              <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
                className={`flex-1 flex flex-col items-center justify-center gap-1 min-h-15 rounded-control text-[13px] font-semibold ${tab === t ? "text-accent" : "text-muted"}`}>
                <Icon name={icon} />
                {label}
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  );

  function toGroup(p: PictureState): PictureState {
    // Group starts with cutouts, except screenshots; photos without one are sent for it
    const layers = p.layers.map((l) => {
      if (l.kind !== "photo") return l;
      const photo = photoOf(l);
      if (!l.edit.source.cutoutRevision) {
        if (photo) retry(photo.key);
        pendingCut.current.add(l.id);
        return l;
      }
      return { ...l, edit: edit(l.edit, { source: { ...l.edit.source, removeBackground: true } }) };
    });
    return arrange({ ...p, layers }, sizes, { kind: "group" });
  }
}

/** Grows or shrinks an item around its middle, staying at least partly in the collage. */
function resize(l: Layer, factor: number): Layer {
  const f = l.frame;
  const width = Math.min(1, Math.max(0.05, f.width * factor));
  const height = (f.height * width) / f.width;
  return { ...l, frame: { x: f.x + (f.width - width) / 2, y: f.y + (f.height - height) / 2, width, height } };
}

/** A look's background as CSS, for its small swatch. */
function swatch(background: PictureState["background"]): string {
  if (background.kind === "color") return background.color;
  if (background.kind === "gradient") return `linear-gradient(${180 + background.angle}deg, ${background.from}, ${background.to})`;
  return "#ffffff";
}

/** The layouts for this many photos, each drawn small with the seller's own photos. The suggestion is first. */
function LayoutChoices({ picture, sizes, pictures, offered, current, onChoose }: {
  picture: PictureState; sizes: Record<string, { width: number; height: number }>; pictures: CollagePictures;
  offered: string[]; current: string | null; onChoose: (id: string) => void;
}) {
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const renderer = useMemo(() => new CollageRenderer(), []);
  const ready = Object.keys(pictures.layers).length;
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const id of offered) {
        const c = canvases.current.get(id);
        if (!c) continue;
        const small = { ...arrange(picture, sizes, { template: id }), layers: arrange(picture, sizes, { template: id }).layers.map((l) => ({ ...l, label: null })) };
        renderer.render(c, small, pictures, { maxSide: 180 });
      }
    }, 120);
    return () => clearTimeout(timer);
    // Redrawn when the photos, their edits or the shape change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offered.join(), ready, picture.output.width, picture.output.height, JSON.stringify(picture.layers.map((l) => l.edit.source)), picture.background]);
  return (
    <ul aria-label="Layouts" className="flex gap-3 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 pb-1 lg:grid lg:grid-cols-3 lg:overflow-visible">
      {offered.map((id, i) => {
        const t = TEMPLATES.find((x) => x.id === id)!;
        const active = id === current;
        return (
          <li key={id} className="shrink-0 w-24 lg:w-auto">
            <button type="button" aria-pressed={active} onClick={() => onChoose(id)} className="block w-full rounded-control outline-none focus-visible:ring-2 ring-accent ring-offset-2 text-left">
              <span className={`grid place-items-center aspect-square rounded-control border bg-canvas p-1 ${active ? "ring-[3px] ring-accent" : ""}`}>
                <canvas ref={(el) => { if (el) canvases.current.set(id, el); else canvases.current.delete(id); }} aria-hidden className="max-w-full max-h-full" />
              </span>
              <span className={`block mt-1 text-[13px] font-semibold leading-tight ${active ? "text-accent" : ""}`}>{i === 0 ? "Suggested" : t.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
