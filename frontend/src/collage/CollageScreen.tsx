import { coverChanges, reportCoverChanges } from "./shownSync";
import { historyWithPhotoCovers } from "./photoCovers";
import { loadLocalEdit } from "../studio/edits";
import { useMedia, WIDE } from "../lib/screen";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { RuleWhy } from "./RuleBox";
import { edit, MAX_COVERS, type Cover, type EditState, type Rect } from "../editor/editState";
import { outputToPhoto } from "../editor/geometry";
import { FONT_FAMILY, loadFonts, type Picture } from "../editor/render";
import { change, endGroup, mapHistory, redo, startHistory, undo, type History } from "../lib/history";
import { usePhotos, type StudioPhoto } from "../studio/photos";
import { loadPicture, PREVIEW_SIDE } from "../studio/pictures";
import { photoUrl } from "../studio/server";
import { LOOKS } from "../editor/looks";
import { Button, buttonClass, Chip, Icon, IconButton, Switch } from "../studio/ui";
import { GAP, SHAPES, suggest, TEMPLATES, type Shape } from "./arrange";
import { arrange, designOf, LABEL_SIZE, newCollage, placeLabels, setPhotoShapes, setTextMeasure } from "./build";
<<<<<<< HEAD
import { mergedWith, useCollages } from "./collages";
import { meetServer } from "./retaken";
=======
import { setPhotosUpToDate, useCollages } from "./collages";
import { freshRevision, syncScreen, type ScreenSeen } from "./openScreen";
>>>>>>> 9c910f1bc107275b201b81f185b363a2ec2de4a1
import { freshenEdits } from "./freshen";
import { withArrivedCutouts } from "./arrived";
import { asLeft } from "./asLeft";
import { erasedLine, erasedOn, needsOriginal, showsErased } from "./erased";
import { findSerials, nameFirst, namesOf, serialsOf, withFound } from "./serials";
import { COVER_WAIT_MS, coveredPart } from "../studio/saveAllCovers";
import { dividersOf, frameAt, keepInside, MIN_FRAME, MIN_ITEM, moveDivider, moveWithSnap, resizeCorner, turnAt, unturn, type Guide } from "./handles";
import { normalRotate, OFFERED_COVERS, type Layer, type PictureState } from "./pictureState";
import { CollageRenderer, type CollagePictures } from "./render";
import { asPhoto, asScreenshot, looksLikeScreenshot, pictureWord, pngFromCamera, type BeforeScreenshot } from "./screenshot";
import { readRules, SaveCollageSheet } from "./SaveCollageSheet";
import { brokenRules, lastMarket, rememberMarket, ruleLine, type Broken, type Market, type RulesList } from "./rules";

/** The layout once the seller has moved or resized a frame by hand. */
export const CUSTOM = "custom";
/** How long Save waits for photos still finishing before saving with what's there. */
export const SAVE_WAIT_MS = 120_000;
const HINT_SEEN = "studio.collageHintSeen";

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
  /** The collage being made: reading its files takes a moment. */
  const making = useRef<string>(undefined);
  /** What was hidden on the photos couldn't be read, so there is no collage yet: it could show it. */
  const [unread, setUnread] = useState<{ why: "unread" | "full" | "two"; photos: StudioPhoto[] }>();
  useEffect(() => {
    if (!pending || saved?.picture || ready.length !== chosen.length || ready.length < 2 || making.current === collageKey) return;
    making.current = collageKey;
    void Promise.all(ready.map(async (p) => ({
      key: p.key, imageId: p.imageId!, width: p.width!, height: p.height!, editRevision: 0,
      left: await asLeft({ ...p, imageId: p.imageId! }),
      screenshot: looksLikeScreenshot({ name: p.name, type: p.file?.type, width: p.width, height: p.height, camera: p.file && await pngFromCamera(p.file) }),
    }))).then((made) => {
      const known = made.flatMap(({ left, ...p }) => (typeof left === "object" ? [{ ...p, ...left }] : []));
      if (known.length === made.length) return update(collageKey, newCollage(known));
      // One reason at a time, those the seller has to sort out first
      const [first] = made.flatMap(({ left }) => (typeof left === "string" ? [left] : []));
      setUnread({ why: first ?? "unread", photos: made.filter((p) => p.left === first).map((p) => ready.find((r) => r.key === p.key)!) });
    }, () => setUnread({ why: "unread", photos: ready }));
  });
  // Opened from the server's newest copy, with each photo's newest edit: a photo retaken on another device shows as
  // the new one, read for serial numbers before anything is saved, and never with the old one's covers or cutout
  const [opened, setOpened] = useState<string>();
  const openedAt = useRef(0);
  const hasPicture = !!saved?.picture;
  useEffect(() => {
    if (!hasPicture || opened === collageKey) return;
    let gone = false;
    void upToDate(collageKey).finally(() => {
      if (gone) return;
      openedAt.current = useCollages.getState().collages.find((c) => c.key === collageKey)?.refreshed ?? 0;
      setOpened(collageKey);
    });
    return () => { gone = true; };
  }, [collageKey, hasPicture, opened]);

  // Covers taken off a layer (or put back) are told to the server, so its collage file agrees with the seller
  const lastPicture = useRef(saved?.picture);
  useEffect(() => {
    const now = saved?.picture;
    if (!now || now === lastPicture.current) return;
    const changes = coverChanges(lastPicture.current, now);
    lastPicture.current = now;
    if (changes.size === 0) return;
    void reportCoverChanges(changes, (imageId) => {
      const p = photos.find((x) => x.imageId === imageId);
      return p?.width && p?.height ? { width: p.width, height: p.height } : undefined;
    });
  });
  if (!saved) return <p className="p-6">This collage is no longer available. <a href="#/" className="underline">All photos</a></p>;
  if (!saved.picture) {
    const failed = chosen.length < (pending?.length ?? 0) || chosen.some((p) => p.status === "failed" && !p.imageId);
    return (
      <div className="h-dvh grid place-items-center p-6 text-center">
        <div className="space-y-3">
          <p role="status" className="font-semibold text-lg">{failed ? "Some photos couldn't be added." : unread ? "Not made yet" : "Adding your photos…"}</p>
          {unread && !failed ? (
            <>
              <p className="text-muted max-w-sm break-words">{unread.why === "full"
                ? `${nameFirst(unread.photos[0].name)} has too many hidden parts from two devices to use in a collage. Choose your photos again without it.`
                : unread.why === "two"
                  ? `${nameFirst(unread.photos[0].name)} was edited differently on two devices, so it can't be used in a collage. Choose your photos again without it.`
                  : `We couldn't check what you hid on ${namesOf(unread.photos.map((p) => p.name))}, so the collage might show it.`}</p>
              {unread.why === "unread" && <Button kind="primary" onClick={() => { making.current = undefined; setUnread(undefined); }}>Try again</Button>}
            </>
          ) : <p className="text-muted">{ready.length} of {pending?.length ?? 0} ready</p>}
          <a href="#/" className="block w-fit mx-auto underline min-h-11 py-3">All photos</a>
        </div>
      </div>
    );
  }
  if (opened !== collageKey) return <div className="h-dvh grid place-items-center p-6"><p role="status" className="text-muted">Opening the collage…</p></div>;
  return <CollageScreen key={saved.refreshed ?? 0} collageKey={collageKey} start={saved.picture} changedElsewhere={(saved.refreshed ?? 0) > openedAt.current} />;
}

/**
 * Brings the collage and its photos up to date with the server: its newer copy (changed on another device, or a
 * photo retaken there), each photo's newest edit, and a retaken photo's new size and cutout. True when this
 * browser's collage was replaced by the server's: an open collage then starts again from it.
 */
/**
 * A collage's photos brought up to date: each one's newest edit, and a retaken one's new cutout (`retaken`, image ids),
 * also those a met copy still waits on. Before the collage is replaced, so nothing draws the old one meanwhile.
 */
async function photosUpToDate(collageKey: string, retaken: string[] = []) {
  const collage = useCollages.getState().collages.find((c) => c.key === collageKey);
  const all = usePhotos.getState().photos;
  const photosOf = (imageIds: string[]) => imageIds.flatMap((id) => { const p = all.find((x) => x.imageId === id); return p ? [{ key: p.key, imageId: id }] : []; });
  const waiting = new Set(collage?.picture ? serialsOf(collage.picture).waiting : []);
  const stillMet = collage?.picture?.layers.filter((l) => collage.merged?.retaken.includes(l.id) && waiting.has(l.id)).map((l) => l.photo.imageId) ?? [];
  const edited = await freshenEdits(photosOf([...new Set(collage?.picture?.layers.map((l) => l.photo.imageId) ?? [])]));
  const keys = new Set([...edited, ...photosOf([...retaken, ...stillMet]).map((p) => p.key)]);
  await Promise.all([...keys].map((k) => usePhotos.getState().retakenElsewhere(k)));
}
setPhotosUpToDate(photosUpToDate);

/** The newest copy of a collage and its photos, before it opens or saves. Answers whether it was replaced. */
async function upToDate(collageKey: string): Promise<boolean> {
  const was = useCollages.getState().collages.find((c) => c.key === collageKey)?.refreshed;
  let done = false;
  const before = async (retaken: string[]) => { await photosUpToDate(collageKey, retaken); done = true; };
  try {
    await useCollages.getState().refresh(collageKey, before);
    if (!done) await photosUpToDate(collageKey);
  } catch {
    // The server couldn't be asked: what's here stays
  }
  return useCollages.getState().collages.find((c) => c.key === collageKey)?.refreshed !== was;
}

const CHANGED_ELSEWHERE = "This collage was changed on another device, so it shows the newest copy. Check it, then save.";

function CollageScreen({ collageKey, start, changedElsewhere }: { collageKey: string; start: PictureState; changedElsewhere?: boolean }) {
  const { update, setThumb } = useCollages();
  const { photos, retry } = usePhotos();
  const [history, setHistory] = useState<History<PictureState>>(() => startHistory(start));
  const picture = history.present;
  // Each layer hides what its photo hides now (after a retake, its Undo, or Bring back too). In what this screen
  // draws and saves, not only in storage: the screen keeps its own copy (the tester's gap 3)
  const coversSeen = useRef<string | undefined>(undefined);
  useEffect(() => {
    const ids = [...new Set(picture.layers.map((l) => l.photo.imageId))];
    const edits = new Map(ids.map((id) => {
      const key = photos.find((p) => p.imageId === id)?.key;
      return [id, key ? loadLocalEdit(key) : undefined] as const;
    }));
    // The cutout too: a retake drops it (#176's sign, until photos carry a picture number), so a retake whose covers
    // happen to be equal still runs this again
    const seen = JSON.stringify(ids.map((id) => [id, edits.get(id)?.covers ?? null, edits.get(id)?.source.originalRevision ?? null, edits.get(id)?.source.cutoutRevision ?? null]));
    if (seen === coversSeen.current) return;
    coversSeen.current = seen;
    setHistory((h) => historyWithPhotoCovers(h, (id) => edits.get(id)));
  });
  const design = designOf(picture);
  const [selected, setSelected] = useState<string>();
  const [mode, setMode] = useState<Mode>();
  const [tab, setTab] = useState<"layout" | "look" | "labels">("layout");
  const [ownWords, setOwnWords] = useState("");
  // Said once, after more photos were chosen than a collage holds
  const [problem, setProblem] = useState<string | undefined>(() => {
    const note = sessionStorage.getItem("studio.collageNote") ?? undefined;
    sessionStorage.removeItem("studio.collageNote");
    return note ?? (changedElsewhere ? CHANGED_ELSEWHERE : undefined);
  });
  // "Photo 3 removed." with Undo, for a few seconds or until the next change
  const [removed, setRemoved] = useState<string>();
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(undefined), 8000);
    return () => clearTimeout(timer);
  }, [removed]);
  // Out of space: say so until the seller hides it; after a download, say what is and isn't safe
  const storageFull = useCollages((s) => s.full);
  const [fullDownloaded, setFullDownloaded] = useState(false);
  const [fullHidden, setFullHidden] = useState(false);
  useEffect(() => {
    if (!storageFull) setFullDownloaded(false);
  }, [storageFull]);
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
  const commit = (next: PictureState, group?: string) => { setRemoved(undefined); setHistory((h) => change(h, next, group)); };

<<<<<<< HEAD
  // Saved as it changes, in this browser (the same picture again sends nothing)
  useEffect(() => {
    const stored = useCollages.getState().collages.find((c) => c.key === collageKey)?.picture;
    if (stored !== picture && JSON.stringify(stored) === JSON.stringify(picture)) return;
    update(collageKey, picture);
  }, [collageKey, picture, update]);

  // A save here met another device's newer copy (409): each step takes the same meeting, so the next change, or an
  // Undo, never writes the older copy back over it
  const merged = useCollages((s) => s.collages.find((c) => c.key === collageKey)?.merged);
  const mergedSeen = useRef(merged);
  useEffect(() => {
    if (merged === mergedSeen.current) return;
    mergedSeen.current = merged;
    const met = mergedWith.get(collageKey);
    if (!met || met.at !== merged) return;
    setHistory((h) => mapHistory(h, (p) => meetServer(p, met.raw, met.server, true).picture));
  }, [collageKey, merged]);
=======
  // Saved as it changes, in this browser; a copy stored by anyone else (another tab, a refused save) is taken in
  const stored = useCollages((s) => s.collages.find((c) => c.key === collageKey));
  const written = useRef<ScreenSeen>({ written: JSON.stringify(start) });
  useEffect(() => {
    const { history: next, write } = syncScreen(history, stored, written.current);
    if (next !== history) setHistory(next);
    if (write) update(collageKey, write);
  }, [collageKey, history, stored, update]);
>>>>>>> 9c910f1bc107275b201b81f185b363a2ec2de4a1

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
    // Never a cutout of a picture the photo no longer shows, while the list may still hold it (a retake met here)
    const stale = useCollages.getState().collages.find((c) => c.key === collageKey)?.stale;
    setHistory((h) => mapHistory(h, (p) => withArrivedCutouts(p, (key) => freshRevision(photos.find((ph) => ph.key === key), stale))));
  }, [photos, collageKey]);

  // Pictures: previews, except screenshots, which stay sharp from their full file
  const [loaded, setLoaded] = useState<Record<string, Picture>>({});
  // A photo deleted or expired since: the collage's own copy on the server is used instead
  const serverId = useCollages((s) => s.collages.find((c) => c.key === collageKey)?.serverId);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const urls = picture.layers.map((l) => {
    const cut = l.edit.source.removeBackground && l.edit.source.cutoutRevision;
    const preview = l.kind !== "screenshot";
    const url = serverId && gone.has(l.photo.imageId)
      ? `/api/collages/${serverId}/files/${l.photo.imageId}/${cut ? l.edit.source.cutoutRevision : 0}${preview ? "?size=preview" : ""}`
      : photoUrl(l.photo.imageId, { revision: cut ? l.edit.source.cutoutRevision : null, preview });
    // What was brought back by hand is painted from the photo itself
    const original = !needsOriginal(l) ? undefined
      : serverId && gone.has(l.photo.imageId) ? `/api/collages/${serverId}/files/${l.photo.imageId}/0?size=preview` : photoUrl(l.photo.imageId, { preview });
    return { id: l.id, imageId: l.photo.imageId, url, original, size: sizes[l.id] };
  });
  const urlKey = urls.map((u) => `${u.url} ${u.original ?? ""}`).join("|");
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const { url, size, imageId } of urls.flatMap((u) => (u.original ? [u, { ...u, url: u.original }] : [u]))) {
      if (loaded[url] || asked.current.has(url)) continue;
      asked.current.add(url);
      // Kept by address, so a picture that arrives after the collage moved on is still used later
      loadPicture(url, url.includes("size=preview") ? PREVIEW_SIDE : Infinity, size).then(
        (p) => setLoaded((l) => ({ ...l, [url]: p })),
        (err: Error) => {
          asked.current.delete(url);
          if (serverId && !url.startsWith("/api/collages/") && !gone.has(imageId)) setGone((g) => new Set(g).add(imageId));
          else setProblem(err.message);
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKey, serverId]);
  // Until a photo's new picture arrives (its cutout, say), the one shown before stays, never a blank frame
  const lastShown = useRef(new Map<string, Picture>());
  for (const u of urls) if (loaded[u.url]) lastShown.current.set(u.id, loaded[u.url]);
  // The same object while the same pictures are in use, so the canvas and the thumbnail are only made again for a change
  const picturesKey = urls.map((u) => `${u.id}=${loaded[u.url] ? u.url : lastShown.current.has(u.id) ? "last" : "-"}${u.original && loaded[u.original] ? "+" : ""}`).join("|");
  const pictures: CollagePictures = useMemo(() => ({ layers: Object.fromEntries(urls.flatMap((u) => {
    const p = loaded[u.url] ?? lastShown.current.get(u.id);
    return p ? [[u.id, { photo: p, ...(u.original && loaded[u.original] && { original: loaded[u.original] }) }]] : [];
  })) }), [picturesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Every photo shows its own current picture, so a saved file is exactly what the seller asked for. */
  const allLoaded = urls.every((u) => loaded[u.url] && (!u.original || loaded[u.original]));

  // The canvas fits the space, at the screen's own pixel density
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setView({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const out = picture.output;
  const aspect = out.width / out.height;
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
    // Only when what's drawn changes: storing the thumbnail below re-renders this screen, and drawing after every
    // render made a loop, about once a second while the collage sat open
  }, [picture, pictures, shown.width, shown.height, fontsReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Small picture for the start screen
  useEffect(() => {
    const timer = setTimeout(() => {
      // Not while it's checked for serial numbers: Home would show one
      if (canvas.current && Object.keys(pictures.layers).length === picture.layers.length && serialsOf(picture).waiting.length === 0) setThumb(collageKey, canvas.current.toDataURL("image/webp", 0.6));
    }, 800);
    return () => clearTimeout(timer);
  }, [picture, pictures, collageKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const layer = picture.layers.find((l) => l.id === selected);
  const setLayer = (id: string, change: (l: Layer) => Layer, group?: string) =>
    commit(placeLabels({ ...picture, layers: picture.layers.map((l) => (l.id === id ? change(l) : l)) }), group);

  // ---- Touch ----
  const toCollage = (e: ReactPointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const inside = (p: { x: number; y: number }, b: Rect) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
  /** What is visible at a point, from the top down: labels, then items whose pixel there isn't empty. */
  const under = (p: { x: number; y: number }) => {
    const items: { id: string; label: boolean }[] = [];
    for (const l of [...picture.layers].reverse()) if (l.label && inside(p, l.label.box)) items.push({ id: l.id, label: true });
    for (const l of [...picture.layers].reverse()) {
      // A turned item is found where it is drawn
      const q = unturn(p, l.frame, l.rotate, out.width / out.height);
      if (!inside(q, l.frame)) continue;
      // In a Group, a tap through an empty part of a cutout reaches what is behind it
      if (picture.kind === "group" && l.edit.source.removeBackground && !opaqueAt(l, q)) continue;
      items.push({ id: l.id, label: false });
    }
    if (items.length === 0 && picture.kind === "group") {
      // Nothing exactly there: the nearest item within 24 px, so thin cables can be hit
      const reach = 24 / Math.max(shown.width, 1);
      const near = picture.layers.map((l) => ({ l, d: Math.hypot(Math.max(l.frame.x - p.x, 0, p.x - l.frame.x - l.frame.width), Math.max(l.frame.y - p.y, 0, p.y - l.frame.y - l.frame.height) * (shown.height / shown.width)) }))
        .filter((n) => n.d <= reach).sort((a, b) => a.d - b.d)[0];
      if (near) items.push({ id: near.l.id, label: false });
    }
    return items;
  };
  const hit = (p: { x: number; y: number }) => under(p)[0];
  const lastTap = useRef<{ x: number; y: number; id: string }>(undefined);
  /** Tapping the same spot again selects the item below, then back to the top one. */
  const tapAt = (p: { x: number; y: number }) => {
    const items = under(p).filter((i) => !i.label || picture.kind === "group");
    if (items.length === 0) return undefined;
    const t = lastTap.current;
    const again = t && Math.hypot((t.x - p.x) * shown.width, (t.y - p.y) * shown.height) < 12;
    const i = again ? (items.findIndex((x) => x.id === t.id) + 1) % items.length : 0;
    lastTap.current = { ...p, id: items[i].id };
    return items[i].id;
  };
  /** Whether the shown collage has a non-transparent pixel of this item there, read from the canvas itself. */
  const opaqueAt = (l: Layer, p: { x: number; y: number }) => {
    const c = canvas.current;
    const pics = pictures.layers[l.id];
    if (!c || !pics) return true;
    try {
      const { place } = renderer.placeOf(l, pics, out);
      const q = outputToPhoto({ x: p.x * out.width, y: p.y * out.height }, place, l.edit);
      if (q.x < 0 || q.y < 0 || q.x > 1 || q.y > 1) return false;
      const img = pics.photo;
      const probe = probeCanvas.current ??= document.createElement("canvas");
      probe.width = probe.height = 1;
      const ctx = probe.getContext("2d", { willReadFrequently: true })!;
      ctx.clearRect(0, 0, 1, 1);
      // The image may be a smaller copy than the size it reports
      const source = img.image as HTMLImageElement | HTMLCanvasElement;
      const w = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
      const h = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
      ctx.drawImage(img.image, Math.floor(q.x * w), Math.floor(q.y * h), 1, 1, 0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3] > 20;
    } catch {
      return true;
    }
  };
  const probeCanvas = useRef<HTMLCanvasElement>(undefined);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ id: string; d0: number; mid0: { x: number; y: number }; frame: Rect; subject: EditState["subject"] }>(undefined);
  const spread = () => {
    const [a, b] = [...fingers.current.values()];
    return { d: Math.hypot((a.x - b.x) * shown.width, (a.y - b.y) * shown.height), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  // ---- Gestures (ux-collage-move-resize-2026-12-21.md, section 1) ----
  type Gesture =
    | { kind: "select"; id?: string; start: { x: number; y: number } }
    | { kind: "pan"; id: string; start: { x: number; y: number }; subject: EditState["subject"]; frame: Rect }
    | { kind: "lift"; id: string; start: { x: number; y: number }; frame: Rect }
    | { kind: "move"; id: string; start: { x: number; y: number }; frame: Rect }
    | { kind: "label"; id: string; start: { x: number; y: number }; box: Rect }
    | { kind: "cover"; id: string; start: { x: number; y: number } };
  const gesture = useRef<Gesture & { moved: boolean }>(undefined);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastTapTime = useRef(0);
  const [lifted, setLiftedState] = useState<{ id: string; frame: Rect; target?: string }>();
  // Also kept outside React's state, so letting go always sees the last position
  const liftedNow = useRef<{ id: string; frame: Rect; target?: string }>(undefined);
  const setLifted = (next: { id: string; frame: Rect; target?: string } | undefined) => {
    liftedNow.current = next;
    setLiftedState(next);
  };
  const [guides, setGuides] = useState<Guide[]>([]);
  const touchReach = () => (matchMedia("(pointer: coarse)").matches ? 8 : 6);
  const reach = () => ({ width: touchReach() / Math.max(shown.width, 1), height: touchReach() / Math.max(shown.height, 1) });
  const isCustom = design.template === CUSTOM;
  const stopHold = () => {
    clearTimeout(holdTimer.current);
    holdTimer.current = undefined;
  };
  const endGesture = () => {
    stopHold();
    gesture.current = undefined;
    setLifted(undefined);
    setGhost(undefined);
    // Guides fade shortly after letting go
    setTimeout(() => setGuides([]), 150);
    setHistory(endGroup);
  };
  /** Starts lifting a frame, from the grip or after holding. */
  const lift = (id: string, start: { x: number; y: number }) => {
    const l = picture.layers.find((x) => x.id === id);
    if (!l) return;
    gesture.current = { kind: "lift", id, start, frame: l.frame, moved: true };
    setLifted({ id, frame: l.frame });
    navigator.vibrate?.(10);
  };

  const onDown = (e: ReactPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    fingers.current.set(e.pointerId, toCollage(e));
    if (fingers.current.size === 2) {
      // Two fingers: zoom the photo in its frame (Layout), or resize the item (Group)
      const { d, mid } = spread();
      const target = layer ?? picture.layers.find((l) => l.id === hit(mid)?.id);
      stopHold();
      gesture.current = undefined;
      setLifted(undefined);
      setGhost(undefined);
      if (target) {
        setSelected(target.id);
        const subject = target.edit.subject.mode === "manual" ? target.edit.subject : { mode: "manual" as const, x: 0.5, y: 0.5, scale: 1 };
        pinch.current = { id: target.id, d0: Math.max(d, 1), mid0: mid, frame: target.frame, subject };
      }
      return;
    }
    const p = toCollage(e);
    if (mode === "cover" && layer) {
      gesture.current = { kind: "cover", id: layer.id, start: p, moved: false };
      return;
    }
    const h = hit(p);
    const target = h && picture.layers.find((l) => l.id === h.id);
    if (picture.kind === "group") {
      if (h?.label && target?.label) gesture.current = { kind: "label", id: h.id, start: p, box: target.label.box, moved: false };
      else if (target) gesture.current = { kind: "move", id: target.id, start: p, frame: target.frame, moved: false };
      else gesture.current = { kind: "select", start: p, moved: false };
      return;
    }
    if (target && target.id === selected) {
      // Inside the selected frame: a drag pans the photo, holding lifts the frame
      const subject = target.edit.subject.mode === "manual" ? target.edit.subject : { mode: "manual" as const, x: 0.5, y: 0.5, scale: 1 };
      gesture.current = { kind: "pan", id: target.id, start: p, subject, frame: target.frame, moved: false };
      holdTimer.current = setTimeout(() => {
        if (gesture.current?.kind === "pan" && !gesture.current.moved) lift(target.id, p);
      }, 400);
      return;
    }
    // An unselected frame: a drag changes nothing but the selection
    gesture.current = { kind: "select", id: target?.id, start: p, moved: false };
  };

  const onMove = (e: ReactPointerEvent) => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, toCollage(e));
    const pc = pinch.current;
    if (pc && fingers.current.size === 2) {
      const { d: dist, mid } = spread();
      const k = dist / pc.d0;
      if (picture.kind === "layout") {
        const f = pc.frame;
        const scale = Math.min(6, Math.max(1, pc.subject.mode === "manual" ? pc.subject.scale * k : k));
        const x = (pc.subject.mode === "manual" ? pc.subject.x : 0.5) + (mid.x - pc.mid0.x) / f.width;
        const y = (pc.subject.mode === "manual" ? pc.subject.y : 0.5) + (mid.y - pc.mid0.y) / f.height;
        setLayer(pc.id, (l) => ({ ...l, edit: edit(l.edit, { subject: panned(scale, x, y) }) }), `zoom-${pc.id}`);
      } else {
        setLayer(pc.id, (l) => ({ ...l, frame: keepInside(resizeTo(l, pc.frame, k, { x: mid.x - pc.mid0.x, y: mid.y - pc.mid0.y }).frame, l.rotate, aspect) }), `size-${pc.id}`);
      }
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const p = toCollage(e);
    const dx = p.x - g.start.x;
    const dy = p.y - g.start.y;
    // A drag starts after 8 px, so taps stay taps
    if (!g.moved && Math.hypot(dx * shown.width, dy * shown.height) < 8) return;
    if (!g.moved) {
      g.moved = true;
      stopHold();
      dismissHint();
    }
    switch (g.kind) {
      case "select":
        return;
      case "cover":
        setGhost({ x: Math.min(p.x, g.start.x), y: Math.min(p.y, g.start.y), width: Math.abs(dx), height: Math.abs(dy) });
        return;
      case "pan": {
        const s = g.subject.mode === "manual" ? g.subject : { x: 0.5, y: 0.5, scale: 1 };
        setLayer(g.id, (l) => ({ ...l, edit: edit(l.edit, { subject: panned(s.scale, s.x + dx / g.frame.width, s.y + dy / g.frame.height) }) }), `pan-${g.id}`);
        return;
      }
      case "lift": {
        const others = picture.layers.filter((l) => l.id !== g.id).map((l) => l.frame);
        const { frame, guides: caught } = moveWithSnap(g.frame, dx, dy, others, reach(), GAP);
        setGuides(caught);
        setLifted({ id: g.id, frame: insidePicture(frame), target: frameAt(picture.layers, p, g.id)?.id });
        return;
      }
      case "move": {
        setSelected(g.id);
        const others = picture.layers.filter((l) => l.id !== g.id).map((l) => l.frame);
        const { frame, guides: caught } = moveWithSnap(g.frame, dx, dy, others, reach());
        if (caught.length > guides.length) navigator.vibrate?.(5);
        setGuides(caught);
        setLayer(g.id, (l) => ({ ...l, frame: keepInside(frame, l.rotate, aspect) }), `move-${g.id}`);
        return;
      }
      case "label": {
        const next = { ...picture, design: { ...design, placed: [...new Set([...design.placed, g.id])] }, layers: picture.layers.map((x) => (x.id === g.id && x.label ? { ...x, label: { ...x.label, corner: "free" as const, box: { ...g.box, x: g.box.x + dx, y: g.box.y + dy } } } : x)) };
        commit(placeLabels(next), `label-${g.id}`);
        return;
      }
    }
  };
  const [ghost, setGhost] = useState<Rect>();

  const onUp = (e: ReactPointerEvent) => {
    fingers.current.delete(e.pointerId);
    if (pinch.current) {
      if (fingers.current.size === 0) {
        pinch.current = undefined;
        setHistory(endGroup);
      }
      return;
    }
    const g = gesture.current;
    const dropped = liftedNow.current;
    const p = toCollage(e);
    endGesture();
    if (!g) return;
    if (g.kind === "cover") {
      if (g.moved && layer) addCover(layer, { x: Math.min(p.x, g.start.x), y: Math.min(p.y, g.start.y), width: Math.abs(p.x - g.start.x), height: Math.abs(p.y - g.start.y) });
      return;
    }
    if (g.kind === "lift") {
      if (dropped?.target) return dropOn(g.id, dropped.target);
      if (dropped && g.moved) moveFrameTo(g.id, dropped.frame);
      return;
    }
    // A drag on an unselected frame only selects it
    if (g.kind === "select" && g.moved) {
      if (g.id) setSelected(g.id);
      return;
    }
    if (g.moved) return;
    // A tap
    if (mode === "move" && layer && picture.kind === "layout") {
      const target = hit(p);
      if (target && target.id !== layer.id) dropOn(layer.id, target.id);
      setMode(undefined);
      return;
    }
    const now = Date.now();
    if (g.kind === "pan" && now - lastTapTime.current < 320) {
      // Double tap: the whole photo, or filling the frame
      lastTapTime.current = 0;
      const l = picture.layers.find((x) => x.id === g.id)!;
      const fill = fillScale(l);
      const current = l.edit.subject.mode === "manual" ? l.edit.subject.scale : 1;
      setLayer(g.id, (x) => ({ ...x, edit: edit(x.edit, { subject: { mode: "manual", x: 0.5, y: 0.5, scale: Math.abs(current - 1) < 0.01 ? fill : 1 } }) }));
      return;
    }
    lastTapTime.current = now;
    const id = tapAt(p);
    if (id && id !== selected) showHintOnce();
    setSelected(id);
    if (mode !== "cover") setMode(undefined);
  };

  /** A photo's pan and zoom, never showing an empty edge unless zoomed out to whole. */
  const panned = (scale: number, x: number, y: number): EditState["subject"] => {
    if (scale <= 1) return { mode: "manual", x: 0.5, y: 0.5, scale };
    const room = (scale - 1) / 2 + 0.5;
    const clampTo = (v: number) => Math.min(Math.max(v, 1 - room), room);
    return { mode: "manual", x: clampTo(x), y: clampTo(y), scale };
  };
  /** The zoom at which a photo just fills its frame. */
  const fillScale = (l: Layer) => {
    if (l.kind === "screenshot" || l.edit.source.removeBackground) return 1;
    const shape = shapes[picture.layers.findIndex((x) => x.id === l.id)] ?? 1;
    const frameShape = (l.frame.width * out.width) / (l.frame.height * out.height);
    return Math.max(shape / frameShape, frameShape / shape);
  };
  /** After a frame changes size by hand, its photo fills it again. */
  const refit = (l: Layer): Layer => {
    if (l.kind === "screenshot" || l.edit.source.removeBackground) return l;
    return { ...l, edit: edit(l.edit, { subject: { mode: "manual", x: 0.5, y: 0.5, scale: fillScale(l) } }) };
  };
  /** Layout frames stay wholly inside the picture. */
  const insidePicture = (f: Rect): Rect => ({ ...f, x: Math.min(Math.max(f.x, 0), 1 - f.width), y: Math.min(Math.max(f.y, 0), 1 - f.height) });
  const asCustom = (p: PictureState): PictureState => ({ ...p, design: { ...designOf(p), template: CUSTOM } });

  const dropOn = (id: string, target: string) => {
    if (!isCustom) return swap(id, target);
    // In Custom the frames stay where they are and only trade places
    const a = picture.layers.find((l) => l.id === id)!;
    const b = picture.layers.find((l) => l.id === target)!;
    const traded = { ...picture, layers: picture.layers.map((l) => (l.id === id ? refit({ ...l, frame: b.frame }) : l.id === target ? refit({ ...l, frame: a.frame }) : l)) };
    commit(placeLabels(reorder(traded, id, target)));
  };
  const moveFrameTo = (id: string, frame: Rect) =>
    commit(placeLabels(asCustom({ ...picture, layers: picture.layers.map((l) => (l.id === id ? { ...l, frame } : l)) })));

  // One-time hint on the first selection, once per device
  const [hint, setHint] = useState(false);
  const [more, setMore] = useState(false);
  // Back to the main actions after choosing another photo
  useEffect(() => setMore(false), [selected]);
  const wheelEnd = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showHintOnce = () => {
    if (picture.kind !== "layout" || localStorage.getItem(HINT_SEEN)) return;
    localStorage.setItem(HINT_SEEN, "1");
    setHint(true);
    setTimeout(() => setHint(false), 5000);
  };
  const dismissHint = () => setHint(false);

  /** Pointer handlers for a handle: it reports how far it moved, as collage fractions, and ends as one undo step. */
  // The handle being dragged, with the collage as it was when the drag began; kept across renders
  const handleDragging = useRef<{ key: string; x: number; y: number; picture: PictureState }>(undefined);
  const handleDrag = (key: string, onDelta: (dx: number, dy: number, from: PictureState, e: ReactPointerEvent) => void) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      handleDragging.current = { key, x: e.clientX, y: e.clientY, picture };
      dismissHint();
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const d = handleDragging.current;
      if (!d || d.key !== key) return;
      onDelta((e.clientX - d.x) / shown.width, (e.clientY - d.y) / shown.height, d.picture, e);
    },
    onPointerUp: () => {
      handleDragging.current = undefined;
      setTimeout(() => setGuides([]), 150);
      setHistory(endGroup);
    },
    onPointerCancel: () => {
      handleDragging.current = undefined;
      setGuides([]);
      setHistory(endGroup);
    },
  });
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  /** A layer with this turn; the field is left out at 0, as the format writes it. */
  const withTurn = (l: Layer, rotate: number): Layer => {
    const { rotate: _old, ...rest } = l;
    void _old;
    return rotate ? { ...rest, rotate } : rest;
  };
  const onPicture = (r: Rect): Rect => {
    const x = Math.max(r.x, 0);
    const y = Math.max(r.y, 0);
    return { x, y, width: Math.max(Math.min(r.x + r.width, 1) - x, 0), height: Math.max(Math.min(r.y + r.height, 1) - y, 0) };
  };
  const px = (r: Rect) => ({ left: r.x * shown.width, top: r.y * shown.height, width: r.width * shown.width, height: r.height * shown.height });

  /** Handles for the selected frame or item, drawn over the picture. */
  const handles = () => {
    if (!layer || mode === "cover") return null;
    const f = layer.frame;
    const turned = layer.rotate ?? 0;
    // Only the part on the picture gets handles, so they never cover the panels beside it; a turned item's follow its corners
    const box = px(turned ? f : onPicture(f));
    // Turning is always around the item's true centre, even when part of it is off the picture
    const whole = px(f);
    const centre = { left: whole.left + whole.width / 2, top: whole.top + whole.height / 2 };
    const turnPoint = (left: number, top: number) => {
      if (!turned) return { left, top };
      const a = (turned * Math.PI) / 180;
      const x = left - centre.left;
      const y = top - centre.top;
      return { left: centre.left + x * Math.cos(a) - y * Math.sin(a), top: centre.top + x * Math.sin(a) + y * Math.cos(a) };
    };
    const items: ReactNode[] = [];
    const dot = coarse ? "size-3.5" : "size-2.5";
    const area = coarse ? "size-11" : "size-6";
    // Corners: resize the frame (Layout, which turns it Custom) or the item keeping its shape (Group)
    for (const corner of ["top-left", "top-right", "bottom-left", "bottom-right"] as const) {
      const left = corner.endsWith("left");
      const top = corner.startsWith("top");
      items.push(
        <div key={corner} role="presentation" data-handle={corner}
          className={`absolute ${area} -translate-1/2 grid place-items-center touch-none z-20 ${corner === "top-left" || corner === "bottom-right" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`}
          style={turnPoint(box.left + (left ? 0 : box.width), box.top + (top ? 0 : box.height))}
          {...handleDrag(`corner-${corner}`, (dx, dy, from) => {
            const group = from.kind === "group";
            const startFrame = from.layers.find((l) => l.id === layer.id)!.frame;
            let next = resizeCorner(startFrame, corner, dx, dy, { keepShape: group, aspect, min: group ? MIN_ITEM : MIN_FRAME });
            if (group && turned) {
              // A turned item grows or shrinks around its centre, by how far the corner moved from it
              const start = turnPoint(box.left + (left ? 0 : box.width), box.top + (top ? 0 : box.height));
              const d0 = Math.hypot(start.left - centre.left, start.top - centre.top);
              const d1 = Math.hypot(start.left + dx * shown.width - centre.left, start.top + dy * shown.height - centre.top);
              const k = Math.max(d1 / Math.max(d0, 1), MIN_ITEM / Math.min(startFrame.width, startFrame.height));
              const cx = startFrame.x + startFrame.width / 2;
              const cy = startFrame.y + startFrame.height / 2;
              next = { x: cx - (startFrame.width * k) / 2, y: cy - (startFrame.height * k) / 2, width: startFrame.width * k, height: startFrame.height * k };
            }
            const changed = { ...picture, layers: picture.layers.map((l) => (l.id === layer.id ? (group ? { ...l, frame: keepInside(next, l.rotate, aspect) } : refit({ ...l, frame: next })) : l)) };
            commit(placeLabels(group ? changed : asCustom(changed)), `corner-${layer.id}`);
          })}>
          <span className={`${dot} rounded-full bg-white ring-2 ring-accent outline-1 outline-offset-2 outline-paper shadow`} />
        </div>,
      );
    }
    if (picture.kind === "group") {
      // The turn handle, above the item and turning with it. Shift turns in steps of 15 degrees
      const reachOut = whole.height / 2 + (coarse ? 34 : 26);
      const a = (turned * Math.PI) / 180;
      const at = { left: centre.left + reachOut * Math.sin(a), top: centre.top - reachOut * Math.cos(a) };
      items.push(
        <div key="turn" role="presentation" data-handle="turn" aria-label="Turn this item" title="Turn (Shift: steps of 15°)"
          className="absolute size-11 -translate-1/2 grid place-items-center touch-none cursor-grab z-20" style={at}
          {...handleDrag("turn", (dx, dy, from, e) => {
            // Measured from where the handle was when the drag began: the handle itself moves as the item turns
            const start = from.layers.find((l) => l.id === layer.id)!;
            const startFrame = start.frame;
            const w0 = px(startFrame);
            const a0 = ((start.rotate ?? 0) * Math.PI) / 180;
            const r0 = w0.height / 2 + (coarse ? 34 : 26);
            const at0 = { left: w0.left + w0.width / 2 + r0 * Math.sin(a0), top: w0.top + w0.height / 2 - r0 * Math.cos(a0) };
            const p = { x: (at0.left + dx * shown.width) / shown.width, y: (at0.top + dy * shown.height) / shown.height };
            // Fingers get a wider pull to the straight angles than a mouse
            const rotate = turnAt(p, startFrame, aspect, { fine: e.shiftKey, snap: coarse ? 6 : 4 });
            setLayer(layer.id, (l) => withTurn({ ...l, frame: keepInside(l.frame, rotate, aspect) }, rotate), `turn-${layer.id}`);
          })}>
          <span className={`grid place-items-center rounded-full bg-white ring-2 ring-accent outline-1 outline-offset-2 outline-paper shadow text-print ${coarse ? "size-7" : "size-5.5"}`}>
            <svg viewBox="0 0 24 24" className={coarse ? "size-4.5" : "size-3.5"} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4" />
            </svg>
          </span>
        </div>,
      );
    }
    if (picture.kind === "layout") {
      // Dividers on the gaps beside the selected frame
      for (const d of dividersOf(picture.layers, layer.id)) {
        const mid = (d.from + d.to) / 2;
        const pos = d.axis === "x" ? { left: d.at * shown.width, top: mid * shown.height } : { left: mid * shown.width, top: d.at * shown.height };
        items.push(
          <div key={`div-${d.axis}-${d.before.join()}`} role="presentation" data-handle="divider"
            className={`absolute size-11 -translate-1/2 grid place-items-center touch-none z-20 ${d.axis === "x" ? "cursor-col-resize" : "cursor-row-resize"}`}
            style={pos}
            {...handleDrag(`divider-${d.axis}-${d.before.join()}`, (dx, dy, from) => {
              const snap = touchReach() / (d.axis === "x" ? shown.width : shown.height);
              // The divider as it was when the drag began, so moving it never compounds
              const first = dividersOf(from.layers, layer.id).find((x) => x.axis === d.axis && x.before.join() === d.before.join()) ?? d;
              const moved = moveDivider(from.layers, first, d.axis === "x" ? dx : dy, snap);
              setGuides(moved.snapped !== undefined ? [{ axis: d.axis, at: moved.snapped }] : []);
              const layers = moved.layers.map((l) => ([...d.before, ...d.after].includes(l.id) ? refit(l) : l));
              commit(placeLabels(asCustom({ ...picture, layers })), `divider-${d.axis}-${d.before.join()}`);
            })}>
            <span className={`block rounded-full bg-white ring-2 ring-accent outline-1 outline-offset-2 outline-paper shadow ${d.axis === "x" ? "w-1.5 h-7" : "h-1.5 w-7"}`} />
          </div>,
        );
      }
      // The move grip, centred on the top edge, half outside; just below it when the frame touches the top
      const atTop = f.y * shown.height < 16;
      items.push(
        <div key="grip" role="presentation" data-handle="move" aria-label="Move this photo"
          className="absolute size-11 -translate-x-1/2 -translate-y-1/2 grid place-items-center touch-none cursor-move z-20"
          style={{ left: box.left + box.width / 2, top: box.top + (atTop ? (coarse ? 18 : 14) : 0) }}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            dismissHint();
            lift(layer.id, toCollage(e));
          }}
          onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => endGesture()}>
          <span className={`grid place-items-center rounded-full bg-white ring-2 ring-accent outline-1 outline-offset-2 outline-paper shadow text-print ${coarse ? "size-7" : "size-5.5"}`}>
            <svg viewBox="0 0 24 24" className={coarse ? "size-4.5" : "size-3.5"} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3" />
            </svg>
          </span>
        </div>,
      );
    }
    return items;
  };

  // Keyboard on a computer: arrows move the selected item in a Group or the selection in a Layout,
  // Delete removes it, Escape lets go, Ctrl+Z and Ctrl+Shift+Z undo and redo
  const keys = useRef<(e: KeyboardEvent) => void>(undefined);
  keys.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, [contenteditable]")) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      setRemoved(undefined);
      setHistory(e.shiftKey ? redo : undo);
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      setRemoved(undefined);
      setHistory(redo);
      return;
    }
    if (e.key === "Escape") {
      setSelected(undefined);
      setMode(undefined);
      return;
    }
    if (!layer) return;
    if ((e.key === "Delete" || e.key === "Backspace") && picture.layers.length > 2) {
      e.preventDefault();
      commit(arrange({ ...picture, layers: picture.layers.filter((l) => l.id !== layer.id) }, sizes));
      setSelected(undefined);
      return;
    }
    if (e.key === "Tab" && !e.altKey) {
      e.preventDefault();
      const i = picture.layers.indexOf(layer);
      setSelected(picture.layers[(i + (e.shiftKey ? -1 : 1) + picture.layers.length) % picture.layers.length].id);
      return;
    }
    // [ and ] turn a Group item 1 degree, 15 with Shift
    if (picture.kind === "group" && (e.code === "BracketLeft" || e.code === "BracketRight")) {
      e.preventDefault();
      const by = (e.code === "BracketLeft" ? -1 : 1) * (e.shiftKey ? 15 : 1);
      setLayer(layer.id, (l) => {
        const rotate = normalRotate((l.rotate ?? 0) + by);
        return withTurn({ ...l, frame: keepInside(l.frame, rotate, aspect) }, rotate);
      }, `key-turn-${layer.id}`);
      return;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    // 1% a press, 5% with Shift; presses join into one undo step until a pause
    const by = e.shiftKey ? 0.05 : 0.01;
    const moved = (f: Rect) => ({ ...f, x: f.x + step[0] * by, y: f.y + step[1] * by });
    if (picture.kind === "group") setLayer(layer.id, (l) => ({ ...l, frame: keepInside(moved(l.frame), l.rotate, aspect) }), `key-${layer.id}`);
    else commit(placeLabels(asCustom({ ...picture, layers: picture.layers.map((l) => (l.id === layer.id ? { ...l, frame: insidePicture(moved(l.frame)) } : l)) })), `key-${layer.id}`);
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keys.current?.(e);
    let pause: ReturnType<typeof setTimeout> | undefined;
    const settle = (e: KeyboardEvent) => {
      if (!e.key.startsWith("Arrow")) return;
      clearTimeout(pause);
      pause = setTimeout(() => setHistory(endGroup), 1000);
    };
    window.addEventListener("keydown", listen);
    window.addEventListener("keyup", settle);
    return () => {
      window.removeEventListener("keydown", listen);
      window.removeEventListener("keyup", settle);
    };
  }, []);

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
    // Never dropped in silence: the seller would think a serial number is hidden
    if (!pics) return setProblem("Nothing is hidden yet: this photo is still loading. Drag over it again in a moment.");
    const { place } = renderer.placeOf(l, pics, out);
    const toPhoto = (x: number, y: number) => outputToPhoto({ x: x * out.width, y: y * out.height }, place, l.edit);
    const a = toPhoto(r.x, r.y);
    const b = toPhoto(r.x + r.width, r.y + r.height);
    const cover = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), color: "#14161a" as const };
    const covers = [...(l.edit.covers ?? []), cover];
    if (covers.length > OFFERED_COVERS) return setProblem(`A photo can have up to ${OFFERED_COVERS} covers.`);
    setLayer(l.id, (x) => ({ ...x, edit: edit(x.edit, { covers: covers.slice(0, MAX_COVERS) }) }));
    setHidOn((s) => new Set(s).add(l.id));
  };

  // Shown whole, a photo shows what was erased on it. Said until the seller hides something there, or cuts it out again
  const [hidOn, setHidOn] = useState<ReadonlySet<string>>(new Set());
  const showing = picture.layers.filter((l) => showsErased(l) && !hidOn.has(l.id));
  const sureOf = showing.filter((l) => showsErased(l) === "yes");
  // Those known to have something erased first; the others when they're done
  const erasedNow = sureOf.length ? sureOf : showing;
  const erased = erasedNow.length === 0 ? undefined : {
    line: erasedLine(erasedNow.map((l) => photoOf(l)?.name ?? ""), sureOf.length > 0),
    onHide: () => { setSheet(false); setSelected(erasedNow[0].id); setMode("cover"); },
    // One step for all of them
    onCut: () => setCut(erasedNow, true),
  };

  // Serial numbers, for photos the editor never opened: read once, and covered in every step, so no Undo shows them
  const serials = serialsOf(picture);
  const [answers, setAnswers] = useState<Record<string, Cover[] | null>>({});
  const [slowCheck, setSlowCheck] = useState(false);
  /** Photos covered while this page was open; said here for a moment, and in the Save sheet. */
  const [coveredOn, setCoveredOn] = useState(0);
  const [sayCovered, setSayCovered] = useState(false);
  /** The very photo that's read: a retake changes its stamp, so an answer for the old one never lands on the new. */
  const readOf = (id: string) => {
    const l = picture.layers.find((x) => x.id === id)!;
    return `${id} ${l.photo.imageId} ${photoOf(l)?.stamp ?? 0}`;
  };
  const checkKey = serials.waiting.map(readOf).join("|");
  useEffect(() => {
    let gone = false;
    for (const id of serials.waiting) {
      const l = picture.layers.find((x) => x.id === id)!;
      const p = photoOf(l);
      const key = readOf(id);
      void findSerials({ key: design.photoKeys[id], imageId: l.photo.imageId, width: p?.width, height: p?.height, cutoutRevision: p?.cutoutRevision, stopped: p?.stopped }, () => gone)
        .then((found) => { if (!gone && found !== undefined) setAnswers((a) => ({ ...a, [key]: found })); });
    }
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey]);
  const checking = serials.waiting.length > 0;
  useEffect(() => {
    if (!checking) return setSlowCheck(false);
    const timer = setTimeout(() => setSlowCheck(true), COVER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [checking]);
  useEffect(() => {
    const ready = serials.waiting.flatMap((id): [string, Cover[] | null][] => (readOf(id) in answers ? [[id, answers[readOf(id)]]] : []));
    if (ready.length === 0) return;
    setHistory((h) => mapHistory(h, (p) => ready.reduce((q, [id, found]) => withFound(q, id, found), p)));
    setCoveredOn((n) => n + ready.filter(([, found]) => found?.length).length);
  }, [answers, picture]);
  useEffect(() => {
    if (!coveredOn) return;
    setSayCovered(true);
    const timer = setTimeout(() => setSayCovered(false), 10_000);
    return () => clearTimeout(timer);
  }, [coveredOn]);

  const setLabel = (text: string | null) => {
    if (!layer) return;
    if (text && EMOJI.test(text)) return setProblem("Emoji can't be used in labels.");
    setLayer(layer.id, (l) => ({ ...l, label: text ? { text, lines: [text], corner: l.label?.corner ?? "bottom-left", box: l.label?.box ?? { x: 0, y: 0, width: 0, height: 0 }, size: LABEL_SIZE } : null }));
    setMode(undefined);
    setOwnWords("");
  };

  // One step for all the layers given: each commit starts from this picture, so one per layer would keep only the last
  const setCut = (layers: Layer[], on: boolean) => {
    for (const l of layers) {
      const photo = photoOf(l);
      if (on && !l.edit.source.cutoutRevision && photo) retry(photo.key);
      // A cutout still on its way is no longer wanted when switched off
      if (on && !l.edit.source.cutoutRevision) pendingCut.current.add(l.id);
      else if (!on) pendingCut.current.delete(l.id);
    }
    const ids = new Set(layers.map((l) => l.id));
    commit(placeLabels({ ...picture, layers: picture.layers.map((x) => (ids.has(x.id) ? { ...x, edit: edit(x.edit, { source: { ...x.edit.source, removeBackground: on && x.edit.source.cutoutRevision !== null } }) } : x)) }));
  };
  const pendingCut = useRef(new Set<string>());
  const beforeScreenshot = useRef(new Map<string, BeforeScreenshot>());
  const switchScreenshot = (l: Layer) => {
    if (l.kind !== "screenshot") {
      beforeScreenshot.current.set(l.id, { cut: l.edit.source.removeBackground || pendingCut.current.has(l.id), adjust: l.edit.adjust });
      // A cutout still on its way is no longer wanted
      pendingCut.current.delete(l.id);
      return setLayer(l.id, asScreenshot);
    }
    const before = beforeScreenshot.current.get(l.id);
    const photo = photoOf(l);
    if (photo && asPhoto(l, before).needsCutout) {
      retry(photo.key);
      pendingCut.current.add(l.id);
    }
    setLayer(l.id, (x) => asPhoto(x, before).layer);
  };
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
  const waitingFor = (l: Layer) => removing.includes(l) || !loaded[urls.find((u) => u.id === l.id)?.url ?? ""];
  const failedCut = (l: Layer) => (l.edit.source.removeBackground || pendingCut.current.has(l.id)) && !l.edit.source.cutoutRevision && photoOf(l)?.status === "failed";
  // A cutout that failed doesn't hold saving up; the photo bar offers Try again
  const waitingAny = removing.some((l) => !failedCut(l));
  const [saveWhenReady, setSaveWhenReady] = useState(false);
  const savingSince = useRef<number>(undefined);
  useEffect(() => {
    if (!saveWhenReady) return;
    if (allLoaded && !waitingAny && serials.waiting.length === 0) {
      void save();
      return;
    }
    // Never waits for ever: after 2 minutes it saves with what's there
    // counted from the tap, not from the last photo that finished
    savingSince.current ??= Date.now();
    const giveUp = setTimeout(() => void save(true), Math.max(savingSince.current + SAVE_WAIT_MS - Date.now(), 0));
    return () => clearTimeout(giveUp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveWhenReady, allLoaded, waitingAny, serials.waiting.length]);
  const wanting = picture.layers.filter((l) => l.edit.source.removeBackground || pendingCut.current.has(l.id) || (picture.kind === "group" && l.kind === "photo"));

  // Opened from "Your collage is ready" on the start screen: the sheet, with the file, after that tap
  const [sheet, setSheet] = useState(() => {
    const open = sessionStorage.getItem("studio.openSave") === collageKey;
    if (open) sessionStorage.removeItem("studio.openSave");
    return open;
  });

  // ---- Marketplace notes while editing (ux-marketplace-rules §1, §2A, §5) ----
  const [market, setMarketState] = useState<Market | undefined>(() => lastMarket());
  const [rules, setRules] = useState<RulesList>();
  useEffect(() => void readRules().then(setRules), []);
  const chooseMarket = (m: Market) => { rememberMarket(m); setMarketState(m); setAsking(false); };
  const askedKey = "studio.marketAsked";
  const [asking, setAsking] = useState(false);
  const [skipped, setSkipped] = useState(() => localStorage.getItem(askedKey) === "1");
  // Only once a label is finished, never on each keystroke
  const settled = mode !== "label";
  const breaks = settled ? brokenRules(picture, rules, market === "ebay" ? "ebay" : "other").filter((b) => b.rule.source === "official") : [];
  const hasAdded = picture.layers.some((l) => l.label) || picture.texts.length > 0 || brokenRules(picture, rules, "ebay").some((b) => b.rule.id === "ebay-borders");
  // One prompt at a time: the one-time move hint goes first
  const question = settled && !hint && (asking || (!market && !skipped && hasAdded));
  // Each rule's full note once per collage; after that only the marker, which shows it again
  const seenKey = `studio.ruleNotes.${collageKey}`;
  const [seen] = useState(() => new Set<string>(JSON.parse(localStorage.getItem(seenKey) ?? "[]") as string[]));
  const [open, setOpen] = useState<string>();
  // One note at a time: the next rule's note waits until this one is closed
  const firstNew = open && breaks.some((b) => b.rule.id === open) ? undefined : breaks.find((b) => !seen.has(b.rule.id));
  useEffect(() => {
    if (!firstNew) return;
    seen.add(firstNew.rule.id);
    try { localStorage.setItem(seenKey, JSON.stringify([...seen])); } catch { /* only the note's memory is lost */ }
    setOpen(firstNew.rule.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstNew?.rule.id]);
  const note: Broken | undefined = breaks.find((b) => b.rule.id === open);
  const wide = useWide();
  /** Opens the Save sheet; after Wait, it opens again by itself once the photos are in (or after 2 minutes). */
  // Save first looks at the server: a photo retaken on another device while this was open is read before saving
  const save = (_force = false) => {
    setSaveWhenReady(false);
    savingSince.current = undefined;
    void upToDate(collageKey).then((replaced) => { if (!replaced) setSheet(true); });
  };
  // Back to this tab or app: the same look, so what's on screen is the newest copy
  useEffect(() => {
    const look = () => { if (document.visibilityState === "visible") void upToDate(collageKey); };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [collageKey]);

  const shapes = picture.layers.map((l) => (sizes[l.id].width / sizes[l.id].height));
  const offered = picture.kind === "layout" ? suggest(shapes, design.shape, { inset: true }) : [];
  const covered = layer?.edit.covers?.length ?? 0;

  const message = problem
    ?? (storageFull && !fullHidden ? (fullDownloaded ? STORAGE_FULL_DOWNLOADED : STORAGE_FULL) : undefined)
    ?? (saveWhenReady ? "Finishing the photos. Save opens again when they're ready." : undefined)
    ?? (mode === "cover" ? "Drag across what to hide." : mode === "move" ? "Tap the frame where this photo should go." : undefined)
    ?? erased?.line
    ?? removed
    ?? (removing.length > 0 ? `Removing backgrounds, ${wanting.length - removing.length} of ${wanting.length} done` : undefined)
    ?? (serials.waiting.length > 0 ? `Checking for serial numbers, ${picture.layers.length - serials.waiting.length} of ${picture.layers.length} done` : undefined)
    ?? (sayCovered ? coveredPart(coveredOn) : undefined);
  const allCut = picture.layers.filter((l) => l.kind === "photo").every((l) => l.edit.source.removeBackground || pendingCut.current.has(l.id));
  const look = LOOKS.find((l) => JSON.stringify(l.changes.background) === JSON.stringify(picture.background) && JSON.stringify(l.changes.shadow) === JSON.stringify(picture.shadow));

  const kindRow = (
    <div className="flex items-center gap-2">
      <div role="group" aria-label="Kind" className="flex rounded-control border p-0.5 shrink-0">
        {(["layout", "group"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={picture.kind === k} className={`min-h-11 px-4 outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel rounded-[calc(var(--radius-control)-2px)] font-semibold ${picture.kind === k ? "bg-accent text-accent-ink" : ""}`}
            onClick={() => commit(k === "group" ? toGroup(picture) : arrange(picture, sizes, { kind: "layout" }))}>
            {k === "layout" ? "Layout" : "Group"}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Shape" className="flex ml-auto">
        {(Object.keys(SHAPES) as Shape[]).map((sh) => (
          <button key={sh} type="button" aria-pressed={design.shape === sh} title={SHAPES[sh].name} aria-label={SHAPES[sh].name}
            className={`grid place-items-center size-11 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent ${design.shape === sh ? "text-accent bg-accent-soft" : "text-muted"}`}
            onClick={() => commit(arrange(picture, sizes, { shape: sh }))}>
            <span aria-hidden className="block border-2 border-current rounded-[3px]" style={{ width: SHAPES[sh].width / 75, height: SHAPES[sh].height / 75 }} />
          </button>
        ))}
      </div>
    </div>
  );

  const layoutsRow = picture.kind === "layout" && (
    <>
    {isCustom && (
      <div className="flex items-center gap-2 max-lg:hidden">
        <span className="min-h-11 px-4 rounded-control border-2 border-accent text-accent font-semibold grid place-items-center">Custom</span>
        <Button onClick={() => commit(arrange(asCustom(picture), sizes, { template: offered[0]?.template.id ?? null }))}>Reset layout</Button>
      </div>
    )}
    <LayoutChoices picture={picture} sizes={sizes} pictures={pictures} offered={offered.map((o) => o.template.id)} current={design.template}
      reset={isCustom ? () => commit(arrange(asCustom(picture), sizes, { template: offered[0]?.template.id ?? null })) : undefined}
      onChoose={(id) => commit(arrange(picture, sizes, { template: id }))} />
    </>
  );

  const lookRow = (
    <div className="space-y-1 lg:space-y-2">
      <div className="relative">
      {/* Phones: a fade says the strip goes on */}
      <span aria-hidden className="lg:hidden pointer-events-none absolute -right-1 inset-y-0 w-6 z-10 bg-linear-to-l from-panel to-transparent" />
      <ul className="flex gap-2 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 pr-6 lg:pr-1 py-1 lg:py-0 lg:grid lg:grid-cols-3 lg:overflow-visible">
        {LOOKS.filter((l) => l.id !== "ebay").map((l) => (
          <li key={l.id} className="shrink-0 min-w-16 lg:w-auto">
            <button type="button" aria-pressed={l === look} onClick={() => commit({ ...picture, background: l.changes.background, shadow: l.changes.shadow })}
              className="block w-full rounded-control outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-panel">
              <span className={`block max-lg:h-12 lg:aspect-[4/3] rounded-control border ${l === look ? "ring-[3px] ring-accent" : ""}`} style={{ background: swatch(l.changes.background) }} />
              <span className={`block mt-1 text-xs lg:text-[13px] font-semibold whitespace-nowrap ${l === look ? "text-accent" : ""}`}>{l.label}</span>
            </button>
          </li>
        ))}
      </ul>
      </div>
      <Switch label="Remove backgrounds" checked={allCut} onChange={(on) => setCut(picture.layers.filter((l) => l.kind === "photo"), on)} />
    </div>
  );

  const labelsRow = (
    <div role="group" aria-label="Label style" className="flex gap-2">
      {(["plain", "highlight"] as const).map((st) => (
        <button key={st} type="button" aria-pressed={picture.labels.style === st} onClick={() => commit({ ...picture, labels: { style: st } })}
          className={`flex-1 min-h-11 rounded-control border outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel font-semibold flex items-center justify-center gap-2 ${picture.labels.style === st ? "border-accent ring-2 ring-accent" : "border-control"}`}>
          <span className={`px-2 py-0.5 text-sm font-bold ${st === "plain" ? "bg-white text-print border rounded-md" : "bg-tag-red text-white rounded-full"}`}>Scratch</span>
          {st === "plain" ? "Plain" : "Highlight"}
        </button>
      ))}
    </div>
  );

  const photoBar = layer && (
    <section aria-label={`${pictureWord(layer.kind, photoOf(layer)?.name)} ${picture.layers.indexOf(layer) + 1} settings`} data-photo-bar className="lg:space-y-2">
      {/* Phones show which photo by its outline on the collage; the title would cost a row */}
      <div className="flex items-center justify-between max-lg:hidden">
        <h2 className="font-semibold">{pictureWord(layer.kind, photoOf(layer)?.name)} {picture.layers.indexOf(layer) + 1}</h2>
        <Button kind="quiet" onClick={() => { setSelected(undefined); setMode(undefined); }}>Done</Button>
      </div>
      <div className="flex gap-2">
      <div className="flex-1 min-w-0">
      {mode === "label" ? (
        <div className="space-y-2">
          <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 lg:flex-wrap">
            {LABELS.map((t) => <Chip key={t} className="shrink-0" active={layer.label?.text === t} onClick={() => setLabel(t)}>{t}</Chip>)}
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (ownWords.trim()) setLabel(ownWords.trim()); }}>
            <input value={ownWords} maxLength={24} onChange={(e) => setOwnWords(e.target.value)} placeholder="Own words" aria-label="Own words, up to 24 characters"
              className="flex-1 min-w-0 min-h-11 rounded-control border border-control bg-paper px-3 outline-none focus-visible:ring-2 focus-visible:ring-accent" />
            <Button type="submit">Use</Button>
            {layer.label && <Button kind="quiet" onClick={() => setLabel(null)}>Remove</Button>}
          </form>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {/* On phones the rarer actions sit behind More, so the bar is never more than two rows */}
          {(() => {
            const main = (n: ReactNode) => (more ? <span className="contents max-lg:hidden">{n}</span> : n);
            // After doing anything under More, the main actions come back
            const extra = (n: ReactNode) => (more ? <span className="contents" onClick={() => setTimeout(() => setMore(false))}>{n}</span> : <span className="contents max-lg:hidden">{n}</span>);
            const cut = layer.edit.source.removeBackground || pendingCut.current.has(layer.id);
            return (
              <>
                {main(<>
                  {photoOf(layer) && <a href={`#/photo/${photoOf(layer)!.key}?from=${collageKey}`} className={`${buttonClass("plain")} shrink-0`}>Edit</a>}
                  {layer.kind === "photo" && <Chip className="shrink-0" active={cut} onClick={() => setCut([layer], !cut)}>{cut ? "Cut out" : "Whole"}</Chip>}
                  {failedCut(layer) && <Chip className="shrink-0" active={false} onClick={() => retry(photoOf(layer)!.key)}>Try again</Chip>}
                  <Chip className="shrink-0" active={!!layer.label} onClick={() => setMode("label")}>Label</Chip>
                  <Chip className="shrink-0" active={mode === "cover"} disabled={mode !== "cover" && !pictures.layers[layer.id]} onClick={() => setMode(mode === "cover" ? undefined : "cover")}>Cover{covered ? ` (${covered})` : ""}</Chip>
                  {picture.kind === "layout" ? (
                    <Chip className="shrink-0" active={mode === "move"} onClick={() => setMode(mode === "move" ? undefined : "move")}>Move</Chip>
                  ) : (
                    <>
                      <IconButton icon="minus" label="Smaller" onClick={() => setLayer(layer.id, (l) => ({ ...l, frame: keepInside(resize(l, 1 / 1.1).frame, l.rotate, aspect) }))} />
                      <IconButton icon="plus" label="Larger" onClick={() => setLayer(layer.id, (l) => ({ ...l, frame: keepInside(resize(l, 1.1).frame, l.rotate, aspect) }))} />
                    </>
                  )}
                </>)}
                {extra(<>
                  {covered > 0 && <Chip className="shrink-0" active={false} onClick={() => setLayer(layer.id, (l) => ({ ...l, edit: edit(l.edit, { covers: (l.edit.covers ?? []).slice(0, -1) }) }))}>Undo cover</Chip>}
                  {picture.kind === "layout" ? (
                    <>
                      {picture.layers[0].id !== layer.id && <Chip className="shrink-0" active={false} onClick={() => swap(layer.id, picture.layers[0].id)}>Make main</Chip>}
                      {isCustom && <Chip className="shrink-0" active={false} onClick={() => commit(arrange(picture, sizes, { template: offered[0]?.template.id ?? null }))}>Reset layout</Chip>}
                    </>
                  ) : (
                    <>
                      {layer.rotate ? <Chip className="shrink-0" active={false} onClick={() => setLayer(layer.id, (l) => withTurn({ ...l, frame: keepInside(l.frame, 0, aspect) }, 0))}>Straighten</Chip> : null}
                      <Chip className="shrink-0" active={false} onClick={() => commit(placeLabels({ ...picture, layers: [...picture.layers.filter((l) => l.id !== layer.id), layer] }))}>Bring forward</Chip>
                      <Chip className="shrink-0" active={false} onClick={() => commit(placeLabels({ ...picture, layers: [layer, ...picture.layers.filter((l) => l.id !== layer.id)] }))}>Send back</Chip>
                    </>
                  )}
                  {/* A screenshot is shown whole and keeps no strokes, so what was erased would be back for good */}
                  {erasedOn(layer.edit) !== "yes" && <Chip className="shrink-0" active={layer.kind === "screenshot"} onClick={() => switchScreenshot(layer)}>Screenshot</Chip>}
                  {picture.layers.length > 2 && <Chip className="shrink-0" active={false} onClick={() => {
                    commit(arrange({ ...picture, layers: picture.layers.filter((l) => l.id !== layer.id) }, sizes));
                    setSelected(undefined); setMore(false);
                    setRemoved(`${pictureWord(layer.kind, photoOf(layer)?.name)} ${picture.layers.indexOf(layer) + 1} removed.`);
                  }}>Remove</Chip>}
                </>)}
              </>
            );
          })()}
        </div>
      )}
      </div>
      {/* Phones: Done always at the top right, More under it */}
      <div className="lg:hidden shrink-0 flex flex-col gap-2">
        <Chip active={false} onClick={() => { setSelected(undefined); setMode(undefined); setMore(false); }}>Done</Chip>
        {mode !== "label" && <Chip active={false} aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Back" : "More"}</Chip>}
      </div>
      </div>
    </section>
  );

  const strip = (
    <ul aria-label="Photos in this collage" className={`flex gap-2 justify-center px-3 pb-2 ${picture.kind === "group" ? "" : "max-lg:hidden"}`}>
      {picture.layers.map((l, i) => (
        <li key={l.id}>
          <button type="button" aria-pressed={selected === l.id} aria-label={`Select ${pictureWord(l.kind, photoOf(l)?.name).toLowerCase()} ${i + 1}`}
            onClick={() => { setSelected(l.id); setMode(undefined); }}
            className={`block size-11 lg:size-14 rounded-control overflow-hidden border bg-panel outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-paper ${selected === l.id ? "ring-[3px] ring-accent" : ""}`}>
            <img src={urls.find((u) => u.id === l.id)?.url} alt="" className="size-full object-contain" />
          </button>
        </li>
      ))}
    </ul>
  );

  const prompts = (question || note) ? (
    <div className="space-y-2 max-lg:pointer-events-none">
        {question && (
          <div role="group" aria-label="Where will you sell this?" className="flex flex-wrap items-center gap-2 rounded-control bg-panel border shadow-float lg:shadow-none px-3 py-1 pointer-events-auto">
            <p className="text-sm font-semibold basis-full pt-1">Where will you sell this?</p>
            {(["ebay", "facebook", "other"] as const).map((m) => (
              <Chip key={m} active={market === m} className="min-h-11 px-3" onClick={() => chooseMarket(m)}>{m === "ebay" ? "eBay" : m === "facebook" ? "Facebook" : "Other"}</Chip>
            ))}
            <IconButton icon="close" label="Not now" onClick={() => {
              setAsking(false);
              setSkipped(true);
              try { localStorage.setItem(askedKey, "1"); } catch { /* asked again next time */ }
            }} />
          </div>
        )}
        {!question && note && (
          <div role="status" className="rounded-control note-card shadow-float lg:shadow-none px-3 py-2 text-sm space-y-1 pointer-events-auto">
            <p><span className="font-semibold text-warn"><Icon name="warn" className="inline size-4 -mt-0.5 mr-1" />{ruleLine(note)}</span> {note.what}<RuleWhy rule={note.rule} /></p>
            <div className="flex items-center gap-x-3 whitespace-nowrap">
              <button type="button" className="min-h-11 rounded-control font-semibold underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => { setOpen(undefined); save(); }}>Make an eBay-safe copy</button>
              <a href={note.rule.url} target="_blank" rel="noopener noreferrer" className="min-h-11 rounded-control inline-flex items-center underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent">Read the rule</a>
              <button type="button" className="min-h-11 min-w-11 ml-auto rounded-control font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setOpen(undefined)}>Got it</button>
            </div>
          </div>
        )}
    </div>
  ) : null;

  return (
    <div className="h-dvh flex flex-col safe-top overflow-hidden bg-paper">
      <header className="flex items-center gap-1 px-2 sm:px-4 h-14 shrink-0 bg-panel border-b">
        <a href="#/" aria-label="All photos" title="All photos" className="grid place-items-center size-11 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent"><Icon name="back" /></a>
        <p className="flex-1 min-w-0 truncate font-semibold"><span className="max-[379px]:hidden">Collage</span></p>
        {market && market !== "other" && (
          <button type="button" className="min-h-11 px-3 rounded-full border border-control outline-none focus-visible:ring-2 focus-visible:ring-accent text-sm font-semibold whitespace-nowrap" aria-label={`For ${market === "ebay" ? "eBay" : "Facebook"}. Change where you sell`} onClick={() => setAsking(true)}>
            For {market === "ebay" ? "eBay" : "Facebook"}
          </button>
        )}
        <IconButton icon="undo" label="Undo" disabled={history.past.length === 0} onClick={() => { setRemoved(undefined); setHistory(undo); }} />
        <IconButton icon="redo" label="Redo" disabled={history.future.length === 0} onClick={() => { setRemoved(undefined); setHistory(redo); }} />
        <Button kind="primary" className="ml-1" onClick={() => save()}>Save</Button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div className="flex-1 min-h-0 flex flex-col">
          <div ref={box} className="flex-1 min-h-0 grid place-items-center px-3 py-2 lg:p-3 relative">
            <div className="relative" style={shown}>
              <canvas
                ref={canvas} data-collage aria-label="Your collage" role="img"
                className="block size-full shadow-float touch-none select-none" style={shown}
                onWheel={(e) => {
                  const target = layer ?? picture.layers.find((l) => l.id === hit(toCollage(e as unknown as ReactPointerEvent))?.id);
                  if (!target) return;
                  const k = Math.exp(-e.deltaY * 0.002);
                  if (picture.kind === "layout") {
                    const sub = target.edit.subject.mode === "manual" ? target.edit.subject : { x: 0.5, y: 0.5, scale: 1 };
                    setLayer(target.id, (l) => ({ ...l, edit: edit(l.edit, { subject: panned(Math.min(6, Math.max(1, sub.scale * k)), sub.x, sub.y) }) }), `wheel-${target.id}`);
                  } else {
                    setLayer(target.id, (l) => ({ ...l, frame: keepInside(resizeTo(l, l.frame, k, { x: 0, y: 0 }).frame, l.rotate, aspect) }), `wheel-${target.id}`);
                  }
                  clearTimeout(wheelEnd.current);
                  wheelEnd.current = setTimeout(() => setHistory(endGroup), 400);
                }}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={(e) => { pinch.current = undefined; fingers.current.delete(e.pointerId); endGesture(); }}
              />
              {layer && !lifted && (
                <div aria-hidden className="absolute pointer-events-none border-2 border-accent shadow-[0_0_0_1px_var(--color-paper)]"
                  style={layer.rotate ? { ...px(layer.frame), transform: `rotate(${layer.rotate}deg)` } : px(onPicture(layer.frame))} />
              )}
              {lifted && (
                <>
                  {lifted.target && <div aria-hidden className="absolute pointer-events-none border-[3px] border-accent bg-accent/10" style={px(picture.layers.find((l) => l.id === lifted.target)!.frame)} />}
                  <div aria-hidden className="absolute pointer-events-none border-2 border-accent bg-white/30 shadow-float scale-[1.03]" style={px(lifted.frame)} />
                </>
              )}
              {guides.map((g) => (
                <div key={`${g.axis}${g.at}`} aria-hidden className="absolute pointer-events-none bg-guide"
                  style={g.axis === "x" ? { left: g.at * shown.width, top: 0, width: 1, height: shown.height } : { top: g.at * shown.height, left: 0, height: 1, width: shown.width }} />
              ))}
              {handles()}
              {hint && (
                <p role="status" className="absolute left-1/2 -translate-x-1/2 -top-2 -translate-y-full whitespace-nowrap rounded-full bg-toast text-ink text-[13px] px-3 py-1.5 pointer-events-none shadow-float">
                  Drag ✥ to move, drag inside to adjust the photo
                </p>
              )}
              {picture.layers.filter((l) => waitingFor(l)).map((l) => (
                <div key={l.id} aria-hidden className="absolute pointer-events-none overflow-hidden motion-reduce:hidden"
                  style={{ left: l.frame.x * shown.width, top: l.frame.y * shown.height, width: l.frame.width * shown.width, height: l.frame.height * shown.height }}>
                  <div className="size-full animate-sweep bg-linear-to-r from-transparent via-white/40 to-transparent" />
                </div>
              ))}
              {market === "ebay" && settled && breaks.flatMap((b) => {
                const at: { id: string; x: number; y: number }[] = b.rule.id === "ebay-added-text" || b.rule.id === "ebay-contact"
                  ? picture.layers.flatMap((l) => (l.label ? [{ id: l.id, x: l.label.box.x, y: l.label.box.y }] : []))
                  : b.rule.id === "ebay-borders"
                    ? picture.layers.filter((l) => l.edit.source.removeBackground && l.edit.background.kind !== "transparent" && JSON.stringify(l.edit.background) !== JSON.stringify(picture.background)).map((l) => ({ id: l.id, x: l.frame.x, y: l.frame.y }))
                    : [];
                return at.map((m) => (
                  <button key={`${b.rule.id}-${m.id}`} type="button" data-rule-marker={b.rule.id} aria-label={`eBay: ${b.rule.rule}. Show the note`}
                    className="absolute -translate-y-full flex items-center gap-1 rounded-full bg-toast text-warn text-[11px] font-semibold px-1.5 py-0.5 shadow-float after:absolute after:-inset-3 after:content-[''] outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    style={{ left: Math.max(0, m.x * shown.width), top: Math.max(18, m.y * shown.height) }} onClick={() => setOpen(b.rule.id)}>
                    <span aria-hidden className="size-1.5 rounded-full bg-warn" />eBay
                  </button>
                ));
              })}
              {ghost && (
                <div aria-hidden className="absolute pointer-events-none bg-ink/80"
                  style={{ left: ghost.x * shown.width, top: ghost.y * shown.height, width: ghost.width * shown.width, height: ghost.height * shown.height }} />
              )}
            </div>
            {/* Floats over the picture's area, so the photo never moves (§5) */}
            <div className="absolute inset-x-3 bottom-2 z-40 pointer-events-none lg:hidden">
              {!wide && prompts}
            </div>
          </div>
          <p role="status" className={`px-4 min-h-6 pb-1 text-sm text-center ${problem || message === STORAGE_FULL || message === STORAGE_FULL_DOWNLOADED || (message && message === erased?.line) ? "text-warn" : "text-muted"} ${message ? "" : "max-lg:hidden"}`}>
            {message}
            {problem && <button type="button" className="ml-2 min-w-11 min-h-11 rounded-control underline outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setProblem(undefined)}>OK</button>}
            {!problem && removed && message === removed && <button type="button" className="ml-2 min-w-11 min-h-11 rounded-control underline font-semibold text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => { setHistory(undo); setRemoved(undefined); }}>Undo</button>}
            {!problem && erased && message === erased.line && <button type="button" className="ml-2 min-w-11 min-h-11 rounded-control underline font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={erased.onHide}>Hide part</button>}
            {!problem && message === STORAGE_FULL && <Button className="ml-2 my-1" onClick={() => void save()}>Download picture</Button>}
            {!problem && message === STORAGE_FULL_DOWNLOADED && <IconButton icon="close" label="Hide this message" className="ml-1 align-middle" onClick={() => setFullHidden(true)} />}
          </p>
          {strip}
        </div>

        {/* Same height whatever it shows, so the picture never jumps under the finger */}
        <aside className="shrink-0 bg-panel border-t lg:border-t-0 lg:border-l lg:w-96 lg:overflow-y-auto thin-scroll p-2 lg:p-5 lg:space-y-4 max-lg:h-36 max-lg:overflow-y-auto">
          {/* On a computer the panel has room: the prompts go at its top, over nothing */}
          {wide && prompts}
          {layer ? photoBar : (
            <>
              <div className={tab === "layout" ? "space-y-1.5 lg:space-y-3" : "max-lg:hidden space-y-3"}>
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
        {(
          <nav aria-label="Tools" className="lg:hidden flex shrink-0 bg-panel safe-bottom px-1">
            {([["layout", "Layout", "crop"], ["look", "Look", "looks"], ["labels", "Labels", "text"]] as const).map(([t, label, icon]) => (
              <button key={t} type="button" aria-pressed={!layer && tab === t} onClick={() => { setTab(t); setSelected(undefined); setMode(undefined); }}
                className={`flex-1 flex flex-col items-center justify-center gap-1 min-h-13 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset text-[13px] font-semibold ${!layer && tab === t ? "text-accent" : "text-muted"}`}>
                <Icon name={icon} />
                {label}
              </button>
            ))}
          </nav>
        )}
      </div>
      {sheet && (
        <SaveCollageSheet
          collageKey={collageKey} photoName={photos.find((p) => p.imageId === picture.layers.find((l) => l.kind === "photo")?.photo.imageId)?.name ?? "photo"} picture={picture} pictures={pictures} sizes={sizes}
          waiting={removing.filter((l) => !failedCut(l)).length + picture.layers.filter((l) => !removing.includes(l) && !loaded[urls.find((u) => u.id === l.id)?.url ?? ""]).length}
          onResize={(output) => setHistory((h) => mapHistory(h, (p) => ({ ...p, output })))}
          serials={{ waiting: serials.waiting.map((id) => photoOf(picture.layers.find((l) => l.id === id)!)?.name ?? ""), unchecked: serials.unchecked.length, covered: coveredOn, slow: slowCheck }}
          erased={erased}
          onWait={() => { setSheet(false); setSaveWhenReady(true); }}
          onSaved={() => { if (storageFull) setFullDownloaded(true); }}
          onClose={() => setSheet(false)}
        />
      )}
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

/** Until the server keeps collages, they live in this browser; when it's full, the seller must know before closing. */
const STORAGE_FULL = "This browser is out of space, so this collage won't be kept after you close the page. Download the picture to keep it.";
const STORAGE_FULL_DOWNLOADED = "Picture downloaded. The collage itself still can't be kept for editing later.";

/** Grows or shrinks an item around its middle, staying at least partly in the collage. */
function resize(l: Layer, factor: number): Layer {
  const f = l.frame;
  const fit = Math.min(1 / f.width, 1 / f.height);
  const width = Math.max(0.05, f.width * Math.min(factor, fit));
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
function LayoutChoices({ picture, sizes, pictures, offered, current, reset, onChoose }: {
  picture: PictureState; sizes: Record<string, { width: number; height: number }>; pictures: CollagePictures;
  offered: string[]; current: string | null; onChoose: (id: string) => void;
  /** On phones a moved layout gets a tile to undo it, in place of the row computers show. */
  reset?: () => void;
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
    <ul aria-label="Layouts" className="flex gap-3 overflow-x-auto [scrollbar-width:none] -mx-1 px-1 pt-1 pb-0.5 lg:pt-0 lg:pb-1 lg:grid lg:grid-cols-3 lg:overflow-visible">
      {reset && (
        <li className="shrink-0 w-16 lg:hidden">
          <button type="button" onClick={reset} className="grid place-items-center size-16 rounded-control border-2 border-accent text-accent text-xs font-semibold leading-tight text-center outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-panel">
            Custom<br />Reset
          </button>
        </li>
      )}
      {offered.map((id, i) => {
        const t = TEMPLATES.find((x) => x.id === id)!;
        const active = id === current;
        const name = i === 0 ? "Suggested" : t.name;
        return (
          <li key={id} className="shrink-0 w-16 lg:w-auto">
            <button type="button" aria-pressed={active} title={name} onClick={() => onChoose(id)}
              className="group relative block w-full rounded-control outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-panel text-left">
              <span className={`relative grid place-items-center aspect-square rounded-control border bg-paper p-1 overflow-hidden ${active ? "ring-[3px] ring-accent" : ""}`}>
                <canvas ref={(el) => { if (el) canvases.current.set(id, el); else canvases.current.delete(id); }} aria-hidden className="max-w-full max-h-full" />
                {/* Phones show the name only while the tile is held or focused */}
                <span aria-hidden className="lg:hidden absolute inset-x-0 bottom-0 bg-toast/90 text-ink text-[11px] font-semibold leading-tight px-1 py-0.5 opacity-0 group-active:opacity-100 group-focus-visible:opacity-100 transition-opacity">{name}</span>
              </span>
              {active && <span aria-hidden className="lg:hidden absolute -top-1 -right-1 grid place-items-center size-5 rounded-full bg-accent text-accent-ink text-xs font-bold shadow-float">✓</span>}
              <span className={`max-lg:sr-only block mt-1 text-[13px] font-semibold leading-tight ${active ? "text-accent" : ""}`}>{name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Grows or shrinks an item from its size at the start of a pinch, never larger than the collage nor entirely out of it. */
function resizeTo(l: Layer, start: Rect, k: number, moved: { x: number; y: number }): Layer {
  const fit = Math.min(1 / start.width, 1 / start.height);
  const factor = Math.min(Math.max(k, 0.1 / start.width), fit);
  const width = start.width * factor;
  const height = start.height * factor;
  const cx = start.x + start.width / 2 + moved.x;
  const cy = start.y + start.height / 2 + moved.y;
  const x = Math.min(Math.max(cx - width / 2, -width / 2), 1 - width / 2);
  const y = Math.min(Math.max(cy - height / 2, -height / 2), 1 - height / 2);
  return { ...l, frame: { x, y, width, height } };
}

/** The computer arrangement (1024 px and wider, or a phone held sideways), followed as it changes. */
const useWide = () => useMedia(WIDE);
