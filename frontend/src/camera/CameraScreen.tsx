import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "../studio/ui";
import { forcedAnswers, readCamTest } from "./camtest";
import { blindLabel, offInOrder, MOTION_TIP, NO_ANGLE_TIP, pickTip, SAVE_TIP, SHAKE_TIP, type CheckAnswer, type Frame, type ShotCheck } from "./checks";
import { levelOf, PITCH, screenAngle, VIEW_NAME, type Level, type View } from "./level";
import { BOX_HINT, boxFor, CAMERA_BOX, gripAt, keepBox, middleOf, pulled, turnedBox, type Box, type Grip, type Kept } from "./box";
import { Overlay } from "./Overlay";
import { addBlind, blindEntries, blindLines } from "./blindLog";
import { CHECK_MS, CHECK_PX, nextPace, shotChecks } from "./shotChecks";
import { useLevel } from "./useLevel";
import { describeControls } from "./capabilities";
import { canLock, evAfterDrag, gestureOf, GESTURE, landing as fingerLands, pointOf, type Point } from "./controls";
import { chipAt, dragDoes, HALF, inside, sunAt } from "./sun";
import { useControls } from "./useControls";
import { heldReason, releasedBy, SHUTTER_MODE, shutterGate, shutterModeFor, wayOutAfter } from "./shutter";
import { withTakenAt } from "./exifWrite";
import { applyLook, freeLook, keepLook, lookFor, releaseLook } from "./itemLook";
import { CameraError, type CameraSource } from "./source";
import { cameraSource } from "./native/pick";
import { giveDepth } from "./depth";
import { BigTip, CheckLabels } from "./iphone/AppGuide";
import { AppTop } from "./iphone/AppTop";
import { Glass } from "./iphone/Glass";
import { glassLevel, usesGlass, type GlassLevel } from "./glass";
import { bigLine, labelsOf, type SaidOfPhoto } from "./iphone/appTip";
import { ShotLanding, ShotPreview, ShotView, type ShotShown } from "./iphone/ShotPreview";
import { afterSaving, shotResult, shownShot, takenWith, type TakenWith } from "./iphone/shotResult";
import { frameFit } from "./iphone/frameFit";
import { smallCopy } from "./iphone/smallCopy";
import { usePhotos, type StudioPhoto } from "../studio/photos";
import { DistanceStrip } from "./native/DistanceStrip";
import { loadShots, noteSharp, noteShot, shotOf, takeByHand, useShots } from "./native/shots";
import { ShutterGuard, swallowTaps } from "./shutterGuard";
import { shakeCounts, useShake } from "./shake";

// The checks' frame: CHECK_PX (320) on its long side, where the thresholds hold; the rate in nextPace
/** Ready only once everything has been right this long, so it doesn't blink. */
const READY_MS = 300;

/**
 * The camera, in the page: the rear camera with a thirds grid, a box the item should fill, a level and the angle
 * the shot asks for, and one tip at a time. Capture always works (warn, never block). Without a camera, or when
 * it isn't allowed, the seller picks a photo or uses the phone's own camera instead.
 */
/** How long a quiet hint stays up unchanged before it fades. */
const QUIET_MS = 3000;
/** How long the camera may take to start before the seller is offered another way (it still goes live if it comes). */
const START_MS = 8000;
/** A camera that keeps ending: at most this many restarts in RESTART_MS, then the seller gets the other ways in. */
const RESTARTS = 3;
const RESTART_MS = 10000;
/** A live picture that hasn't moved this long, or whose camera has ended without saying so, starts again. */
export const STUCK_MS = 3000;
/** While the camera starts (or the browser asks to allow it), Pick a photo is offered after this. */
const PICK_MS = 1000;
/** How long the "Focus on a part?" link stays after a tap. */
const LINK_MS = 8000;
/** The iPhone app's big line after a photo: how long "Photo taken" and then the result stay over a tip. */
const TAKEN_MS = 1200;
const RESULT_MS = 2500;
const NO_PHOTOS: StudioPhoto[] = [];
/** One finger on the picture, from down to up. */
interface Press { id: number; x: number; y: number; t: number; mode: "down" | "press" | "drag" | "box" | "none"; ev0: number; sun?: boolean; grip?: Grip; box0?: Box; set0?: Kept; timer?: ReturnType<typeof setTimeout> }
/** How long "Couldn't save that photo" stays up. */
const NOTICE_MS = 4000;
/** How long a pulled box rests before the focus goes to its middle. */
const AIM_MS = 300;
/** Said once on this phone, the first time the camera shows its box. */
const BOX_TIP = "Pull a corner to fit the box to your item", BOX_TIP_MS = 5000, BOX_TOLD = "studio.boxTold";
/** The glass without a reading this long after the picture came: the angle isn't measured, and it says so. */
const NO_ANGLE_MS = 1500;
/** After the photo's small copy: past ShotLanding's 850 ms. */
const FIT_MS = 1500;

/**
 * starting: asked for the camera. live: the picture is showing. paused: the phone took the camera away for a while
 * (a call, Siri). tap: the browser wouldn't play the picture until a tap. slow: no answer yet after START_MS.
 * none: no camera, or it wasn't allowed.
 */
type CamState = "starting" | "live" | "paused" | "tap" | "slow" | "none";

export function CameraScreen({ title, view, free = false, keepsBackground = false, item, checks: given, multiple = false, onPhoto, onOpen, onFallback, onPick, onClose }: {
  /** What the shot is, e.g. "Front". */
  title?: string;
  /** The item the photos are for: its first photo's exposure and white balance are kept for the rest (itemLook). */
  item?: string;
  /** The angle the shot asks for; none for a close-up. */
  view?: View;
  /** A shot whose angle the phone can't judge (under, a close-up, items together): the shutter never waits for the level. */
  free?: boolean;
  /** A shot that keeps its real background: nothing is cut out, so there is no box. */
  keepsBackground?: boolean;
  /** The live shot checks (Habibi's piece mounts here); our first versions when none are given. */
  checks?: ShotCheck[];
  /** Stays open after a photo (the start screen); one photo, then closes (a guided shot). */
  multiple?: boolean;
  /** `box`: where in the photo the item is; none for the whole photo. Returns the photo's key where its progress can be followed: the iPhone app then shows it beside the shutter. */
  onPhoto: (file: File, box?: Box) => string | void;
  /** Opens one of the photos just taken, leaving the camera. */
  onOpen?: (key: string) => void;
  /** Opens the file picker or the phone's own camera; called from a tap, so the browser allows it. */
  onFallback: () => void;
  /** Opens the photo library (no camera): the camera's own Pick a photo. */
  onPick: () => void;
  onClose: () => void;
}) {
  const test = useMemo(() => readCamTest(), []);
  const video = useRef<HTMLVideoElement>(null);
  // Where the picture comes from: the browser's camera today; the phone's own through the app shell later
  const source = useMemo<CameraSource>(() => cameraSource(() => video.current), []);
  // The phone's own camera draws under the page: the page goes see-through while the camera is open (native only)
  const behind = !!source.behind;
  // The frame is the box: it chooses the item. In the iPhone app; back on at each opening
  const [whole, setWhole] = useState(false);
  const boxed = behind && !keepsBackground && !test.blind; // a blind round shows no box, so it has none
  // As the seller pulled it, and the shape of the picture then: kept for the next photo of the item, normal for another
  const [pulledBox, setSet] = useState<Kept | undefined>(() => boxFor(item));
  const set = pulledBox?.item === (item ?? "") ? pulledBox : undefined;
  const [size, setSize] = useState<{ width: number; height: number }>();
  const shape = size && size.width / size.height;
  // Turned since, it stays on the same thing; worked out from the box as pulled, so turning back gives exactly that one
  const box = useMemo(() => (!boxed || whole ? undefined : !set ? CAMERA_BOX : shape ? turnedBox(set.box, set.shape, shape) : set.box), [boxed, whole, set, shape]);
  const boxNow = useRef(box);
  useEffect(() => { boxNow.current = box; });
  const checks = useMemo(() => given ?? shotChecks(undefined, () => boxNow.current, BOX_HINT && boxed), [given, boxed]);
  useEffect(() => {
    if (!behind) return;
    document.documentElement.classList.add("camera-behind");
    return () => document.documentElement.classList.remove("camera-behind");
  }, [behind]);
  const [state, setState] = useState<CamState>("starting");
  // Each new value starts the camera afresh (it ended, or the seller asked to try again)
  const [attempt, setAttempt] = useState(0);
  // The iPhone trial's distance test: only with the trial's server
  const trial = useShots((t) => t.trial) && !!source.distance;
  useEffect(() => { if (!trial && source.distance) void loadShots(); }, [trial, source]);
  const restarts = useRef<number[]>([]);
  // The main back lens, pinned once it's known (labels come after the camera is allowed); tried once a visit
  const lens = useRef<{ id?: string; tried: boolean }>({ tried: false });
  const [flash, setFlash] = useState(false);
  const [taken, setTaken] = useState(0);
  // Many photos: one "Take it anyway" and the shutter stops waiting until the camera closes (the tips stay)
  const [waived, setWaived] = useState(false);

  // The iPhone app: the photos of this opening, followed until their cutouts are there
  const [shots, setShots] = useState<{ key: string; small?: string; taken: TakenWith }[]>([]);
  const [saving, setSaving] = useState(false);
  // The iPhone changes its camera for 1x or 2x: a photo then could be soft or dark
  const [changing, setChanging] = useState(false);
  const [landing, setLanding] = useState<{ src: string; from: DOMRect; to: DOMRect }>();
  const [viewing, setViewing] = useState<string>();
  const [said, setSaid] = useState<SaidOfPhoto & { ms: number; inPicture?: boolean }>();
  const previewBox = useRef<HTMLDivElement>(null);
  const smalls = useRef<string[]>([]);
  const closed = useRef(false);
  const presses = useRef(0);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      smalls.current.forEach((u) => URL.revokeObjectURL(u));
      smalls.current = [];
    };
  }, []);
  const photos = usePhotos((s) => (behind && multiple ? s.photos : NO_PHOTOS));
  const followed: ShotShown[] = shots.flatMap((s) => {
    const photo = photos.find((p) => p.key === s.key);
    const known = test.blind ? undefined : s.taken; // a blind round never says what the checks found
    return photo ? [{ ...s, taken: known, photo, result: shotResult(photo, known) }] : [];
  });
  const preview = shownShot(followed);
  // The big line speaks for the newest photo only; an earlier one that failed keeps its cross on the preview
  const newest = followed.at(-1);
  const earlierFailed = preview === newest ? 0 : followed.filter((s) => s.result.sign === "failed").length;

  // The camera. A phone can end it under us: iOS stops it when the tab goes to the background, the screen locks or
  // another app takes the camera; then it starts again (at once if the page shows, else when it shows again), so the
  // seller never gets a frozen picture that still says Ready
  useEffect(() => {
    let over = false;
    let started = false;
    setState("starting");
    const again = () => {
      if (over) return;
      over = true;
      const now = Date.now();
      restarts.current = restarts.current.filter((t) => now - t < RESTART_MS);
      if (restarts.current.length >= RESTARTS) {
        source.stop();
        return setState("none");
      }
      restarts.current.push(now);
      setAttempt((n) => n + 1);
    };
    // Some phones never answer while another app holds the camera: offer the other ways in, still listening
    const slow = setTimeout(() => !over && !started && setState("slow"), START_MS);
    const pinned = lens.current.id;
    // Watched once a second while live: an ended track or a picture that stopped moving (track.stop() sends no
    // "ended") restarts it, so the picture never sits frozen saying Ready. Not while paused by the phone (a call)
    let muted = false;
    let seen: { at: number; p: number } | undefined;
    const watch = setInterval(() => {
      if (over || !started || muted || document.hidden) return void (seen = undefined);
      if (!source.alive()) return again();
      const p = source.progress?.();
      if (p === undefined) return void (seen = undefined);
      const now = Date.now();
      if (!seen || p !== seen.p) seen = { at: now, p };
      else if (now - seen.at >= STUCK_MS) again();
    }, 1000);
    const offs = [
      source.on("ended", () => { if (!over && !document.hidden) again(); }),
      source.on("mute", () => { muted = true; if (!over) setState((st) => (st === "live" ? "paused" : st)); }),
      source.on("unmute", () => { muted = false; seen = undefined; if (!over) setState((st) => (st === "paused" ? "live" : st)); }),
      // The phone turned: the picture's shape changed
      source.on("size", () => { const z = source.size(); if (!over && z) setSize(z); }),
    ];
    source.start({ lensId: pinned }).then(() => {
      if (over) return;
      started = true;
      clearTimeout(slow);
      setSize(source.size());
      setState("live");
      // A phone's default back camera may be a lens that switches by itself or the ultra-wide: the main lens
      // focuses close-ups steadily (2x on it for the closest)
      if (!lens.current.tried) {
        lens.current.tried = true;
        void source.listLenses().then(({ main, current }) => {
          if (!main || over || main.deviceId === current) return;
          lens.current.id = main.deviceId;
          setAttempt((n) => n + 1);
        });
      }
    }, (e: unknown) => {
      const code = e instanceof CameraError ? e.code : "unavailable";
      if (over || code === "stopped") return;
      started = true;
      clearTimeout(slow);
      if (code === "play") return setState("tap");
      // The pinned lens wouldn't open: back to the browser's own choice
      if (code === "lens") {
        lens.current.id = undefined;
        return setAttempt((n) => n + 1);
      }
      setState("none");
    });
    // Shown again: a camera that ended while hidden starts afresh; one the browser paused plays on
    const shown = () => {
      if (document.hidden || over) return;
      void source.wake().then((r) => {
        if (over) return;
        if (r === "restart") again();
        else if (r === "play") setState("tap");
      });
    };
    document.addEventListener("visibilitychange", shown);
    return () => {
      over = true;
      clearTimeout(slow);
      clearInterval(watch);
      offs.forEach((off) => off());
      document.removeEventListener("visibilitychange", shown);
      source.stop();
    };
  }, [attempt, source]);
  const [pickNow, setPickNow] = useState(false);
  useEffect(() => {
    if (state !== "starting") return setPickNow(false);
    const t = setTimeout(() => setPickNow(true), PICK_MS);
    return () => clearTimeout(t);
  }, [state]);
  const tryAgain = () => {
    restarts.current = [];
    setAttempt((n) => n + 1);
  };
  // Which start of the camera is running, for its controls: the same through a pause, none while it starts again
  const running = state === "live" || state === "paused" ? attempt : undefined;
  const cam = useControls(source, running);

  // The seller's finger on the picture: a tap focuses and exposes there, a long press locks both, and a vertical
  // drag moves the exposure, but only after a tap has set the point (a swipe on its own never changes it)
  const [point, setPoint] = useState<{ p: Point; at: number }>();
  const [pointShown, setPointShown] = useState(false);
  const [linkShown, setLinkShown] = useState(false);
  const [guide, setGuide] = useState(false);
  useEffect(() => {
    if (!point) return;
    setPointShown(true);
    const t = setTimeout(() => setPointShown(false), GESTURE.showMs);
    return () => clearTimeout(t);
  }, [point]);
  useEffect(() => {
    if (!point) return;
    setLinkShown(true);
    const t = setTimeout(() => setLinkShown(false), LINK_MS);
    return () => clearTimeout(t);
  }, [point?.p]);
  useEffect(() => { setPoint(undefined); }, [running]);
  const press = useRef<Press>(undefined);
  const dragTo = (st: Press, dy: number, height: number) => {
    const r = cam.controls?.exposure.compensation;
    if (r) cam.setEv(evAfterDrag(st.ev0, dy, height, r));
    setPoint((was) => was && { p: was.p, at: performance.now() });
  };
  const pull = (st: Press, dx: number, dy: number, r: DOMRect) => {
    if (st.grip && st.box0 && shape) setSet({ item: item ?? "", box: pulled(st.box0, st.grip, dx / r.width, dy / r.height), shape });
  };
  // Focus and exposure follow the middle of a box that was moved, as they do the picture's otherwise. A new start or
  // LiDAR's camera (`swaps`) begins in the middle again. Once the box rests; never over a lock or the item's kept look
  const [lookKept, setLookKept] = useState(false);
  const [swaps, setSwaps] = useState(0), [letGo, setLetGo] = useState(0);
  const aiming = useRef<ReturnType<typeof setTimeout>>(undefined), aimed = useRef(false), mayAim = useRef(true);
  useEffect(() => { mayAim.current = !cam.locked && !lookKept; });
  useEffect(() => { aimed.current = false; }, [running, swaps]);
  const aim = box && middleOf(box), aimX = aim?.x ?? 0.5, aimY = aim?.y ?? 0.5;
  useEffect(() => {
    const middle = Math.hypot(aimX - 0.5, aimY - 0.5) < 0.01;
    if (!behind || !cam.controls || (middle && !aimed.current)) return;
    aiming.current = setTimeout(() => {
      if (!mayAim.current) return;
      aimed.current = !middle;
      void source.setFocusExposurePoint({ x: aimX, y: aimY });
    }, AIM_MS);
    return () => clearTimeout(aiming.current);
  }, [behind, cam.controls, source, swaps, letGo, aimX, aimY]);
  useEffect(() => { keepBox(item, set?.box, set?.shape ?? 1); }, [item, set]);
  const toggleWhole = () => {
    // Back from the whole photo it's the normal box: the way to undo a pull
    if (whole) setSet(undefined);
    setWhole(!whole);
  };
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (state !== "live" || e.button > 0 || (e.target as HTMLElement).closest("button,a,pre")) return;
    const held = press.current;
    const how = fingerLands(held, { id: e.pointerId, primary: e.isPrimary, t: performance.now() });
    if (how !== "new") {
      clearTimeout(held?.timer);
      if (held?.mode === "box" && how === "undo") setSet(held.set0);
      if (held?.mode === "drag" && how === "undo") cam.setEv(held.ev0);
      if (held && held.mode !== "press") held.mode = "none";
      return;
    }
    clearTimeout(held?.timer);
    clearTimeout(aiming.current);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // a pointer the browser doesn't know (a synthetic one): the moves still come to the picture
    }
    const p = pointOf(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    const st: Press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), mode: "down", ev0: cam.ev };
    // A tap or a long press is always the camera's, on the box's line too; only a finger that moves takes the box along
    if (box) {
      const r = e.currentTarget.getBoundingClientRect();
      st.box0 = box;
      st.set0 = set;
      st.grip = gripAt(e.clientX - r.left, e.clientY - r.top, box, r);
      const at = cam.controls?.exposure.compensation && point && st.t - point.at < GESTURE.showMs ? sunAt(point.p, r, box) : undefined;
      st.sun = !!at && inside(at, e.clientX - r.left, e.clientY - r.top);
    }
    press.current = st;
    // The sun is only for dragging: a finger that rests on it sets no new point
    if (st.sun) return;
    st.timer = setTimeout(() => {
      if (press.current !== st || st.mode !== "down" || !cam.controls || !canLock(cam.controls)) return;
      st.mode = "press";
      setPoint({ p, at: performance.now() });
      void cam.lock(p);
    }, GESTURE.pressMs);
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = press.current;
    if (!st || st.id !== e.pointerId || st.mode === "press" || st.mode === "none") return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    const height = e.currentTarget.getBoundingClientRect().height;
    if (st.mode === "drag") return dragTo(st, dy, height);
    if (st.mode === "box") return pull(st, dx, dy, e.currentTarget.getBoundingClientRect());
    const does = dragDoes({ dx, dy, box: !!st.box0, grip: st.grip, sun: !!st.sun, shows: !!point && performance.now() - point.at < GESTURE.showMs });
    if (!does) return;
    clearTimeout(st.timer);
    st.mode = does === "light" ? "drag" : does;
    if (does === "box") pull(st, dx, dy, e.currentTarget.getBoundingClientRect());
    if (does === "light") dragTo(st, dy, height);
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = press.current;
    if (!st || st.id !== e.pointerId) return;
    press.current = undefined;
    clearTimeout(st.timer);
    if (st.mode !== "down" || st.sun) return;
    // A press too short to lock, or on a camera that can't: a tap
    const g = gestureOf(e.clientX - st.x, e.clientY - st.y, performance.now() - st.t, true, false);
    if (g !== "tap" && g !== "press") return;
    const p = pointOf(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    setPoint({ p, at: performance.now() });
    void cam.tap(p);
  };
  const onCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (press.current?.id !== e.pointerId) return;
    clearTimeout(press.current?.timer);
    press.current = undefined;
  };
  // One look per item: set again when the camera opens for it, kept after its first photo; the seller can let go
  useEffect(() => {
    setLookKept(false);
    const look = item ? lookFor(item) : undefined;
    if (!look || !cam.controls) return;
    let over = false;
    void applyLook(source, cam.controls, look).then((done) => { if (!over && done) setLookKept(true); });
    return () => { over = true; };
  }, [item, cam.controls, source]);
  const releaseItemLook = () => {
    if (!item) return;
    releaseLook(item);
    setLookKept(false);
    // The box may have moved while the look was held: focus and exposure go to it now, also back to the middle
    void freeLook(source).then(() => {
      aimed.current = true;
      setLetGo((n) => n + 1);
    });
  };
  const coarse = useMatch("(pointer: coarse)");
  const ios = isIOS();

  // ?camcaps=1: what this camera lets the page control, shown for a check on a real phone (and in the console)
  const [caps, setCaps] = useState<string[]>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!test.caps || running === undefined) return;
    let over = false;
    void source.capabilities().then((c) => {
      if (over) return;
      console.info("[camera] controls:", c);
      setCaps([source.label(), ...describeControls(c)]);
    });
    return () => { over = true; };
  }, [test.caps, running, source]);
  // ?camblindlog=1: the blind rounds' log, in the same readout
  useEffect(() => {
    if (test.blindLog && running !== undefined) setCaps(blindLines(blindEntries()));
  }, [test.blindLog, running]);

  // The browser wanted a tap before it plays the picture
  const startTapped = () => {
    source.resume().then(() => {
      setSize(source.size());
      setState("live");
    }, () => setState("none"));
  };

  // The screen stays on while the camera is open (the seller is arranging the item; a locked screen ends the camera).
  // The browser lets go of it when the page hides, so it's asked for again when it shows; nothing where it isn't offered
  useEffect(() => {
    if (state !== "live") return;
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const hold = () => {
      if (document.hidden || !navigator.wakeLock) return;
      navigator.wakeLock.request("screen").then((l) => {
        if (over) return void l.release().catch(() => undefined);
        void lock?.release().catch(() => undefined);
        lock = l;
      }, () => undefined);
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", hold);
      void lock?.release().catch(() => undefined);
    };
  }, [state]);

  // The picture as it shows: the largest box of the picture's shape that fits the stage, so the guides sit on the
  // picture and never on the bars around it (object-fit: contain)
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number }>();
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setRoom({ width: e.contentRect.width, height: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const shown = fitBox(size, room);
  // Native: the preview follows the picture box
  const picture = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = picture.current;
    if (!behind || !el || !source.place) return;
    const r = el.getBoundingClientRect();
    source.place({ x: r.left, y: r.top, width: r.width, height: r.height });
  }, [behind, source, shown?.width, shown?.height, room?.width, room?.height]);

  // The keyboard on a computer: Space or Enter takes the photo, Escape closes
  const keys = useRef({ take: () => {}, onClose });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); keys.current.onClose(); return; }
      const t = e.target as HTMLElement | null;
      if ((e.key === " " || e.key === "Enter") && !(t && t.closest("button,a,input,select,textarea"))) { e.preventDefault(); keys.current.take(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const { tilt, ask, denied } = useLevel(test);
  const { shaking, atShutter } = useShake(test);
  // A phone held upright: the quiet hint goes in a strip of its own under the top bar, never over the item
  // (as the desk: and land: variants in index.css; a media query can't say "not this and not that")
  const desk = useMatch("(min-width: 1024px) and (min-height: 500px)"), land = useMatch("(min-width: 640px) and (max-height: 499.98px)");
  const upright = !desk && !land;
  // Only where the camera can be made brighter
  const lit = shown && cam.controls?.exposure.compensation ? shown : undefined;
  const sunPlace = lit && point && pointShown ? sunAt(point.p, lit, box) : undefined;
  // Placed from the square's inner corner (its border is 2 px)
  const sun = sunPlace && lit && point && { left: sunPlace.x - point.p.x * lit.width + HALF - 2, top: sunPlace.y - point.p.y * lit.height + HALF - 2, width: sunPlace.width, height: sunPlace.height };
  const chip = lit && cam.ev !== 0 && !sunPlace ? chipAt(lit, box, lookKept || !upright) : undefined; // sideways the big tip is at the top
  // One angle is a must there, shown as a sheet of glass (glass.ts), in place of the level's line and numbers
  const glassy = usesGlass({ behind, multiple, blind: !!test.blind, free, view });
  const lastLevel = useRef<Level>(undefined), was = lastLevel.current;
  const glass = tilt && glassy ? glassLevel(tilt, was as GlassLevel | undefined) : undefined;
  const level = glass ?? (tilt ? levelOf(tilt, view ?? (multiple ? "free" : undefined), was) : undefined);
  useEffect(() => { lastLevel.current = level; });
  const [unread, setUnread] = useState(false), silent = glassy && !tilt && state === "live";
  useEffect(() => {
    if (!silent) return;
    const t = setTimeout(() => setUnread(true), NO_ANGLE_MS);
    return () => {
      clearTimeout(t);
      setUnread(false);
    };
  }, [silent]);

  // The live checks, on a small copy of the frame
  const [answers, setAnswers] = useState<CheckAnswer[]>([]);
  const lastFrame = useRef<Frame>(undefined);
  useEffect(() => {
    if (test.state) return setAnswers(test.state === "ok" ? forcedAnswers("blur").map((a) => ({ id: a.id, ok: true })) : forcedAnswers(test.state));
    if (state !== "live" || checks.length === 0) return;
    // The rate adapts: when the checks average over SLOW_MS a frame, 5 a second, so a slow phone's preview stays smooth
    const pace = { avg: 0, every: CHECK_MS };
    let timer: ReturnType<typeof setTimeout>;
    let over = false;
    const tick = async () => {
      if (!document.hidden) {
        const t0 = performance.now();
        const frame = await source.previewFrame(CHECK_PX).catch(() => undefined);
        if (over) return;
        if (frame) {
          lastFrame.current = frame;
          setAnswers(checks.map((c) => { try { return c.run(frame); } catch { return { id: c.id, ok: true }; } }));
          pace.every = nextPace(pace, performance.now() - t0);
        }
      }
      timer = setTimeout(tick, pace.every);
    };
    timer = setTimeout(tick, pace.every);
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [state, checks, test.state, source]);

  const [near, setNear] = useState<CheckAnswer>(); // LiDAR's, from DistanceStrip
  const all: CheckAnswer[] = near ? [near, ...answers] : [...answers];
  if (shaking !== undefined) all.push(shakeCounts(shaking, answers.find((a) => a.id === "blur")) ? { id: "shake", ok: false, tip: SHAKE_TIP } : { id: "shake", ok: true });
  const gate = shutterGate(shutterModeFor(test.shutter ?? SHUTTER_MODE, { free, blind: !!test.blind, waived }), level);
  if (level && gate.levelTips) all.push({ id: "angle", ok: level.atAngle, tip: level.atAngle ? undefined : level.tip }, { id: "level", ok: level.straight, tip: level.straight ? undefined : level.tip });
  if (denied || unread) all.push({ id: "motion", ok: false, tip: glassy ? NO_ANGLE_TIP : MOTION_TIP });
  // While the glass leans, its own word is the one thing to do; nothing else is asked for beside it
  const leaning = !!glass && gate.held;
  const picked = pickTip(all);
  // A photo that couldn't be saved says so, loud, over any tip
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);
  const tip = notice ?? picked.tip;
  const loud = !!notice || picked.loud;
  // The iPhone app shows each check's reading, so there Ready waits for the picture's own answers
  // and with the glass for the phone's angle: without one the shutter works, but nothing says Ready
  const right = state === "live" && picked.ready && (!behind || answers.length > 0) && (!glassy || !!level);
  // A quiet hint fades after a while unchanged, so it's not noise; a loud one stays while it's true
  const [faded, setFaded] = useState<string>();
  useEffect(() => {
    if (!tip || loud) return;
    const t = setTimeout(() => setFaded(tip), QUIET_MS);
    return () => clearTimeout(t);
  }, [tip, loud]);
  // A blind round shows no tips (a photo that couldn't be saved still says so)
  const blind = test.blind;
  const showTip = blind || leaning ? !!notice : tip && (loud || behind || faded !== tip); // the iPhone app's tip stays: it's the first thing to look at
  const tipInStrip = upright && !loud;
  // Ready after a short hold of all-right
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!right) return setReady(false);
    const t = setTimeout(() => {
      setReady(true);
      if (!blind) navigator.vibrate?.(30);
    }, READY_MS);
    return () => clearTimeout(t);
  }, [right, blind]);
  // What the seller sees: nothing of it in a blind round
  const seen = ready && !blind && !changing;
  // The iPhone app: four labels and one big tip, both from the checks alone
  const working = newest?.result.sign === "working" ? { text: newest.result.text, tone: "hint" as const } : undefined;
  const big = behind && state === "live" ? bigLine({ said: notice ? undefined : said, working: notice ? undefined : working, tip: showTip ? tip : undefined, loud, ready: seen }) : undefined;
  const beside = behind ? "px-3! text-[14px]!" : ""; // one each side of the shutter, on the narrowest iPhone too
  const labels = behind && !blind ? labelsOf(state === "live" ? all : [], glassy) : undefined;

  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(undefined), said.ms);
    return () => clearTimeout(t);
  }, [said]);
  useEffect(() => {
    if (state !== "live" || !boxed) return;
    try {
      if (localStorage.getItem(BOX_TOLD)) return;
      localStorage.setItem(BOX_TOLD, "1");
    } catch {
      return; // nothing can be kept: better never than each time
    }
    // `late`: what holds the photo back is still said first
    setSaid({ text: BOX_TIP, tone: "hint", ms: BOX_TIP_MS, late: true });
  }, [state, boxed]);
  // The newest photo's result, once: the cutout is there, or it failed. Without words in a blind round
  const outcome = newest && ["good", "look", "failed"].includes(newest.result.sign) ? newest : undefined;
  const told = useRef<string>(undefined);
  useEffect(() => {
    if (!outcome) return void (told.current = undefined);
    const now = `${outcome.key} ${outcome.result.sign} ${outcome.result.text}`;
    if (told.current === now || blind) return;
    told.current = now;
    setSaid({ text: outcome.result.text, more: outcome.result.more, tone: outcome.result.sign === "good" ? "ready" : "fix", ms: RESULT_MS, late: true });
  }, [outcome?.key, outcome?.result.sign, outcome?.result.text, blind]);

  // "hold": the shutter waits for the level; after a while the seller may take it anyway
  const [anyway, setAnyway] = useState(false);
  // With the glass each way out is for one photo: then the wait begins again
  const [outs, setOuts] = useState(0);
  useEffect(() => {
    setAnyway(false);
    const after = wayOutAfter(glassy);
    if (!gate.held || after === undefined) return;
    const t = setTimeout(() => setAnyway(true), after);
    return () => clearTimeout(t);
  }, [gate.held, glassy, outs]);
  // The glass's own shutter stays shut even then: only the button takes that one
  const held = gate.held && (glassy || !anyway);

  // One photo per press: taps while it's saved, and just after, do nothing (shutterGuard.ts)
  const guard = useRef(new ShutterGuard());
  const take = (out = false) => {
    // A blind round on an iPhone: motion is asked for in the shutter's own tap, with no level shown (iOS's prompt says
    // nothing about the test), so the log gets the tilt and turning from then on
    if (blind && ask) ask();
    // How the phone was turning at the shutter, for tuning the shake limits on real phones: the console only, never sent
    const turning = atShutter();
    if (turning) console.info("[camera] turning at the shutter, deg/s:", turning);
    if (!source.size() || state !== "live" || (held && !(out && anyway)) || changing || viewing || !guard.current.press(performance.now())) return;
    const released = releasedBy(glassy, level);
    if (glassy && out) setOuts((n) => n + 1);
    setFlash(true);
    setLanding(undefined);
    setSaid(undefined);
    const follow = behind && multiple, press = ++presses.current;
    setSaving(true);
    const answered = all, within = box, showed = lastFrame.current; // as they were at the shutter
    setTimeout(() => setFlash(false), 150);
    const at = new Date();
    const byHand = takeByHand();
    // A blind round: what would have shown, kept for the photo's name
    const label = blind ? blindLabel(all, ready) : undefined;
    // Motion not allowed is a note in the log, not a fault (it never stops Ready)
    const off = offInOrder(all).filter((id) => id !== "motion");
    const tilted = level?.tilt, turned = screenAngle();
    // Short of memory, a phone may give no photo at full size: the source tries once more smaller, then we say so.
    // A still from the web's live view has no EXIF: its taken time is written in, as a camera does
    void source.capture({ box: within }).catch(() => undefined).then(async (got) => {
      if (got && got.meta.source === "web") got = { ...got, blob: await withTakenAt(got.blob, at) };
      guard.current.done(performance.now());
      setSaving(false);
      if (!got) return setNotice(SAVE_TIP);
      // The item's first photo: its look is kept (and set now, for the next shots in this opening)
      if (item && !lookFor(item)) {
        const look = keepLook(item, got.meta);
        if (look && cam.controls) void applyLook(source, cam.controls, look).then((done) => { if (done) setLookKept(true); });
      }
      setNotice(undefined);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const name = label ? `camera-${stamp}-r${blind}-${label}.jpg` : `camera-${stamp}.jpg`;
      if (trial) noteShot(name, shotOf(got, byHand.cm, at, tilted, turned, released));
      byHand.used();
      if (blind || test.log) addBlind({ at: at.toISOString(), round: blind ?? 0, name, tips: off, ready, noMotion: denied || !level, mean: turning?.mean, peak: turning?.peak, pitch: tilted?.pitch, roll: tilted?.roll });
      const file = new File([got.blob], name, { type: got.blob.type || "image/jpeg" });
      giveDepth(file, got.depth);
      const key = onPhoto(file, within);
      setTaken((n) => n + 1);
      if (follow && key) {
        const { blob, width, height, meta } = got;
        const first = takenWith(answered, meta);
        setShots((s) => [...s, { key, taken: first }]);
        if (!blind) setSaid(first.fault ? { text: first.fault.text, tone: "fix", ms: RESULT_MS }
          // The picture itself says it; the line only where nothing moves over the picture. VoiceOver hears it either way
          : { text: "Photo taken", tone: "ready", ms: TAKEN_MS, inPicture: !window.matchMedia("(prefers-reduced-motion: reduce)").matches });
        // Made after the photo is on its way, so neither the upload nor the next photo waits for it
        void smallCopy(blob, width, height, () => !closed.current, within).then((copy) => {
          // Into the record even if the camera has been closed since
          if (trial && copy?.read && copy.blur) {
            const { blur, read, frame } = copy, sharp = { soft: !blur.ok, norm: read.norm, dir: read.dir, luma: read.luma };
            void noteSharp(name, sharp);
            // Once the photo has shrunk into the preview: it takes a moment's work, and nothing waits for it
            if (showed && frame) setTimeout(() => void noteSharp(name, sharp, frameFit(showed, frame)), FIT_MS);
          }
          if (closed.current) return copy && URL.revokeObjectURL(copy.url);
          const now = takenWith(afterSaving(answered, copy?.blur), meta, copy?.blur ? "read" : "unread");
          setShots((s) => s.map((x) => (x.key === key ? { ...x, small: copy?.url, taken: now } : x)));
          const latest = presses.current === press; // not once the next photo has begun: its own picture and words come
          // The saved photo is softer than the live view said: said now, while the item is still in hand
          if (latest && !blind && now.fault && now.fault.text !== first.fault?.text) setSaid({ text: now.fault.text, tone: "fix", ms: RESULT_MS });
          if (!copy) return setSaid((was) => was && { ...was, inPicture: false });
          smalls.current.push(copy.url);
          const from = picture.current?.getBoundingClientRect(), to = previewBox.current?.getBoundingClientRect();
          if (from && to && latest) setLanding({ src: copy.url, from, to });
        });
      }
      if (!multiple) {
        // The finger may still be tapping: those taps land on nothing, not on what's under the shutter
        swallowTaps();
        onClose();
      }
    });
  };

  useEffect(() => { keys.current = { take: () => take(), onClose: viewing ? () => setViewing(undefined) : onClose }; });

  // Above everything else on the page (toasts, sheets, notes), at the end of the page so nothing later covers it
  return createPortal(
    <div className="cam-layer">
    {/* A phone: the whole screen. A computer: a large window over the page */}
    <div aria-hidden="true" className="fixed inset-0 hidden desk:block bg-paper/80" onClick={onClose} />
    <div role="dialog" aria-modal="true" aria-label={title ? `Camera: ${title}` : "Camera"}
      className={`fixed inset-0 flex flex-col ${behind ? "bg-transparent land:grid-cols-[auto_minmax(0,1fr)_auto] land:grid-rows-[minmax(0,1fr)_auto]" : "bg-paper safe-top safe-bottom safe-x land:grid-cols-[1fr_auto] land:grid-rows-[auto_1fr]"} text-ink desk:inset-x-[max(2rem,calc((100vw-64rem)/2))] desk:inset-y-8 desk:rounded-2xl desk:border desk:border-line desk:bg-panel desk:shadow-2xl land:grid`}>
      {/* While a photo is open large, nothing behind it can be reached or read out */}
      <div className="contents" inert={!!viewing}>
      {/* A phone held sideways: the picture takes the height, the shutter goes to a column on the right */}
      {behind ? <AppTop title={title} level={state === "live" && !blind && !glassy ? level : undefined} view={view && VIEW_NAME[view]} count={multiple ? taken : 0} onClose={onClose}
        action={boxed && (
          <button type="button" aria-pressed={whole} disabled={state !== "live"} onClick={toggleWhole}
            className={`min-h-11 text-sm font-semibold whitespace-nowrap outline-none focus-visible:ring-2 ring-accent disabled:opacity-40 ${whole ? "text-accent" : "text-ink"}`}>
            <span className={`rounded-full bg-raised px-3 py-1.5 ${whole ? "ring-1 ring-accent" : ""}`}>Whole photo</span>
          </button>
        )}>
        {labels && !upright && <CheckLabels labels={labels} column />}
      </AppTop> : (
      <div className="flex items-center gap-3 px-3 py-2 land:col-start-1 land:row-start-1 land:py-0.5">
        <IconButton icon="close" label="Close camera" onClick={onClose} />
        <div className="min-w-0 flex-1">
          {title && <p className="truncate font-semibold">{title}</p>}
          {view && <p className="truncate text-sm text-muted">{VIEW_NAME[view]}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          {/* The level's numbers, here so they never cover the picture or its box; the arrow says which way to go */}
          {state === "live" && level && !blind && (
            <p aria-label={`Tilt ${Math.round(level.tilt.roll)} degrees, angle ${Math.round(level.tilt.pitch)} degrees`}
              className={`whitespace-nowrap rounded-full bg-raised px-3 py-1 text-sm tabular-nums ${level.straight && level.atAngle ? "text-accent" : "text-ink"}`}>
              {turnArrow(level) && <span aria-hidden="true" className="mr-1 font-semibold">{turnArrow(level)}</span>}
              {view !== "top" && <>Level {Math.abs(Math.round(level.tilt.roll))}° · </>}Angle {Math.round(level.tilt.pitch)}°
            </p>
          )}
          {multiple && taken > 0 && <p role="status" className="text-sm text-muted">{taken === 1 ? "1 photo" : `${taken} photos`}</p>}
        </div>
      </div>
      )}

      {/* Its height kept while a hint comes and goes, so the picture doesn't jump */}
      {upright && !behind && state === "live" && (
        <div className="flex h-8 shrink-0 items-center justify-center px-3">
          {showTip && tipInStrip && <p role="status" aria-live="polite" key={tip} className="cam-tip truncate whitespace-nowrap text-sm text-muted">{tip}</p>}
        </div>
      )}

      <div ref={stage} className={`relative flex-1 min-h-0 flex items-center justify-center ${behind ? "bg-transparent land:col-start-2 land:row-start-1" : "bg-black land:col-start-1 land:row-start-2"}`}>
        {/* The frame is the picture as shown, so the guides match the photo that's saved */}
        <div ref={picture} data-camera-picture className="relative touch-none select-none" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel} style={shown ? { width: shown.width, height: shown.height } : { width: "100%", height: "100%" }}>
          <video ref={video} playsInline muted className={`absolute inset-0 size-full object-contain ${behind ? "hidden" : ""}`} />
          {state === "live" && !blind && <Overlay level={glassy ? undefined : level} ready={seen} soft={behind} only={box} whole={boxed && whole} />}
          {state === "live" && glass && shown && <Glass level={glass} box={box} size={shown} ready={seen} low={!!big && !upright} />}
          {state === "live" && glassy && <p role="status" className="sr-only top-1/2 left-1/2">{glass?.tip}</p>}
          {state === "live" && point && pointShown && (
            <div aria-hidden="true" data-camera-point className="pointer-events-none absolute size-18 -translate-x-1/2 -translate-y-1/2 rounded-md border-2 border-accent"
              style={{ left: `${point.p.x * 100}%`, top: `${point.p.y * 100}%` }}>
              {sun && (
                <span data-camera-sun className="absolute grid place-items-center whitespace-nowrap rounded-full bg-toast/85 text-sm font-semibold tabular-nums text-accent" style={sun}>☀ {evText(cam.ev)}</span>
              )}
            </div>
          )}
          {/* It counts for every photo until it's 0 again, so it stays to be seen; the point's own sun says it while that shows */}
          {state === "live" && chip && (
            <button type="button" data-camera-ev onClick={() => cam.setEv(0)} aria-label={`Brightness ${evText(cam.ev)}. Back to normal`}
              className="absolute grid place-items-center whitespace-nowrap rounded-full bg-toast/85 text-sm font-semibold tabular-nums text-accent outline-none focus-visible:ring-2 ring-accent" style={{ left: chip.x, top: chip.y, width: chip.width, height: chip.height }}>
              ☀ {evText(cam.ev)}
            </button>
          )}
          {state === "live" && lookKept && (
            <button type="button" onClick={releaseItemLook}
              className="absolute right-3 top-3 min-h-11 whitespace-nowrap rounded-full bg-toast/85 px-3 py-1 text-sm text-ink">
              Same look as this item · <span className="font-semibold text-accent">Unlock</span>
            </button>
          )}
          {state === "live" && cam.locked && <p role="status" className="absolute left-3 bottom-3 rounded-full bg-accent px-3 py-1 text-sm font-semibold text-accent-ink">AE/AF lock</p>}
          {/* No live focus on a point (an iPhone): the phone's own camera can, one tap away */}
          {state === "live" && point && linkShown && coarse && !blind && cam.controls && !cam.controls.focus.tap && !guide && (
            <button type="button" onClick={() => setGuide(true)}
              className="absolute bottom-3 left-1/2 min-h-11 max-w-[94%] -translate-x-1/2 truncate whitespace-nowrap rounded-full bg-toast/85 px-4 py-2 text-sm text-ink">
              Focus on a part? {ios ? "Use iPhone Camera" : "Use the phone's camera"}
            </button>
          )}
          {guide && (
            <div role="dialog" aria-label="Use the phone's camera" className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-paper/95 p-6 text-center">
              <p className="font-semibold">In the {ios ? "iPhone" : "phone's"} Camera app</p>
              <ol className="max-w-80 list-decimal space-y-1 pl-5 text-left text-sm">
                <li>Tap the item where it should be sharp.</li>
                <li>Press and hold to lock focus and exposure{ios ? " (AE/AF Lock)" : ""}.</li>
                <li>Drag {ios ? "the sun next to the box" : "up or down"} to brighten or darken.</li>
              </ol>
              <Button kind="primary" icon="camera" className="min-h-13" onClick={() => { onFallback(); onClose(); }}>Open the camera</Button>
              <Button className="min-h-11" onClick={() => setGuide(false)}>Back to this camera</Button>
            </div>
          )}
          {flash && <div aria-hidden="true" className="absolute inset-0 bg-ink/70" />}
          {caps && state === "live" && (
            // Over the whole picture, opaque: a screenshot of it shows no room; copyable, to paste into an email
            <div className="absolute inset-0 flex flex-col gap-2 overflow-auto bg-paper p-3">
              <Button className="min-h-11 self-start" onClick={() => { void navigator.clipboard?.writeText(caps.join("\n")).then(() => setCopied(true), () => setCopied(false)); }}>
                {copied ? "Copied" : "Copy these lines"}
              </Button>
              <pre data-camera-caps className="select-text whitespace-pre-wrap text-[12px] leading-snug text-ink">{caps.join("\n")}</pre>
            </div>
          )}
          {big && !upright && <div className="pointer-events-none absolute inset-x-3 top-3 flex justify-center"><BigTip tip={big} over unseen={!!said?.inPicture} /></div>}
          {state === "live" && !behind && showTip && !tipInStrip && (
            // Quiet hints: one line at the very top, over the edge of the picture rather than the item
            <p role="status" aria-live="polite" key={tip} className={`cam-tip absolute left-1/2 -translate-x-1/2 max-w-[94%] rounded-full text-center ${loud ? "top-3 bg-toast/95 px-4 py-2 text-[16px] font-semibold text-warn ring-1 ring-warn/60" : "top-2 truncate whitespace-nowrap bg-toast/75 px-3 py-1 text-sm text-ink"}`}>{tip}</p>
          )}
          {state === "starting" && (
            // The browser may be asking to allow the camera: a photo can come in another way meanwhile
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
              <p role="status" className="text-muted">Starting the camera…</p>
              {pickNow && <Button className="min-h-11" onClick={() => { onPick(); onClose(); }}>Pick a photo</Button>}
            </div>
          )}
          {state === "paused" && <p role="status" className="absolute inset-0 flex items-center justify-center text-muted">Camera paused</p>}
          {state === "tap" && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <Button kind="primary" icon="camera" className="min-h-13" onClick={startTapped}>Start the camera</Button>
            </div>
          )}
          {(state === "none" || state === "slow") && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
              <p>{state === "slow" ? "The camera hasn't started." : "The camera isn't available here, or it wasn't allowed."}</p>
              <Button kind="primary" icon="camera" className="min-h-13" onClick={() => { onFallback(); onClose(); }}>Use your phone's camera or a photo</Button>
              <Button className="min-h-11" onClick={() => { onPick(); onClose(); }}>Pick a photo</Button>
              {typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && <Button className="min-h-11" onClick={tryAgain}>Try again</Button>}
            </div>
          )}
        </div>
      </div>

      {behind && upright && (
        // Room for two lines, so a longer tip never moves the picture
        <div className="shrink-0 bg-paper px-3 pt-2">
          {labels && <CheckLabels labels={labels} />}
          <div className="mt-1 flex h-12 items-center justify-center"><BigTip tip={big} unseen={!!said?.inPicture} /></div>
        </div>
      )}
      {trial && !blind && (
        <DistanceStrip source={source} running={running} box={box} taking={saving} onChanging={setChanging} onFree={() => { if (cam.locked) void cam.unlock(); setSwaps((n) => n + 1); }} onNear={setNear}
          className="bg-paper land:col-start-2 land:row-start-2 land:h-[calc(3.25rem+env(safe-area-inset-bottom))] land:pb-[env(safe-area-inset-bottom)]" />
      )}
      <div className={`grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 pointer-coarse:gap-3 land:row-start-1 land:grid-cols-1 land:grid-rows-[1fr_auto_1fr] land:justify-items-center land:px-3 ${behind ? "bg-paper pt-1 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] land:col-start-3 land:row-span-2 land:pr-[max(1rem,env(safe-area-inset-right))] land:py-4" : "pt-4 pb-4 pointer-coarse:pb-8 land:col-start-2 land:row-span-2 land:py-2"}`}>
        <div className="justify-self-end land:justify-self-center land:self-end">{ask && !blind && state === "live" && <Button className={`min-h-11 whitespace-nowrap ${beside}`} onClick={ask}>{glassy ? "Show angle" : "Show the level"}</Button>}
          {gate.held && anyway && state === "live" && <Button className={`min-h-11 whitespace-nowrap ${beside}`} disabled={changing} onClick={() => { if (multiple && !glassy) setWaived(true); take(true); }}>Take it anyway</Button>}</div>
        <div className="relative flex items-center gap-3">
          <button type="button" aria-label={seen ? "Take photo, ready" : changing ? "Take photo, waiting: the zoom is changing" : held && level ? `Take photo, waiting: ${glass?.tip ?? heldReason(level)}` : "Take photo"} disabled={state !== "live" || held || changing} onClick={() => take()}
            className={`size-18 shrink-0 rounded-full border-4 outline-none focus-visible:ring-2 ring-accent ring-offset-2 ring-offset-paper ${leaning && state === "live" ? "border-control bg-transparent" : `disabled:opacity-40 ${seen ? "cam-ready border-accent bg-accent" : "border-ink bg-ink/90"}`}`} />
          {/* The word by the shutter: Ready when all is right; on a computer it says what the button does, and its key */}
          {!behind && <p aria-hidden="true" data-camera-word className={`w-24 text-sm pointer-coarse:absolute pointer-coarse:top-full pointer-coarse:left-1/2 pointer-coarse:mt-1 pointer-coarse:w-auto pointer-coarse:-translate-x-1/2 pointer-coarse:whitespace-nowrap ${seen ? "font-semibold text-accent" : held && level && state === "live" ? "font-semibold text-ink" : "text-muted pointer-coarse:invisible"}`}>
            {seen ? "Ready" : held && level && state === "live" ? heldReason(level) : <>Take photo<span className="block text-xs">Space</span></>}
          </p>}
        </div>
        {behind ? (
          // Its size is kept from the start: the preview's place, then Pick a photo as an icon. The caption has its own line.
          // Sideways the column is as wide as "Take it anyway" from the start, so the picture stays put when that comes
          <div className="flex items-center gap-2 justify-self-start pb-5 land:min-w-33 land:justify-center land:justify-self-center land:self-start land:pt-6">
            {multiple && <ShotPreview shot={preview} earlierFailed={earlierFailed} count={followed.length} saving={saving} boxRef={previewBox} onOpen={() => { if (preview) { setLanding(undefined); setViewing(preview.key); } }} />}
            {state === "live" && <IconButton icon="photos" label="Pick a photo" className="bg-raised" onClick={() => { onPick(); if (!multiple) onClose(); }} />}
          </div>
        ) : <div className="justify-self-start land:justify-self-center land:self-start land:pt-6">{state === "live" && <Button className={`min-h-11 whitespace-nowrap ${beside}`} onClick={() => { onPick(); if (!multiple) onClose(); }}>Pick a photo</Button>}</div>}
      </div>
      </div>
      {landing && <ShotLanding {...landing} onDone={() => setLanding(undefined)} />}
      {viewing && <ShotView shots={followed} at={viewing} onAt={setViewing} onRetry={(key) => usePhotos.getState().retry(key)} onEdit={onOpen} onClose={() => setViewing(undefined)} />}
    </div>
    </div>,
    document.body,
  );
}

/** Which way to move: aim (↑ ↓) before the horizon (↺ ↻), as the tip says; none when both are right. */
export function turnArrow(level: Level): string | undefined {
  if (!level.atAngle && level.target !== undefined) return level.target === PITCH.top ? "↓" : level.tilt.pitch > level.target ? "↑" : "↓";
  if (!level.straight) return level.tilt.roll > 0 ? "↺" : "↻";
  return undefined;
}

/** The largest box of the picture's shape inside the room (object-fit: contain). */
export function fitBox(picture?: { width: number; height: number }, room?: { width: number; height: number }) {
  if (!picture?.width || !picture.height || !room?.width || !room.height) return undefined;
  const k = Math.min(room.width / picture.width, room.height / picture.height);
  return { width: Math.floor(picture.width * k), height: Math.floor(picture.height * k) };
}

/** The exposure as the seller reads it: +0.5, 0, −1.0. */
const evText = (ev: number) => (ev === 0 ? "0" : `${ev > 0 ? "+" : "−"}${Math.abs(ev).toFixed(1)}`);

/** An iPhone or iPad (iPadOS says it's a Mac, with touch). */
function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Whether a media query matches, live. */
function useMatch(query: string): boolean {
  const get = () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const change = () => setOn(m.matches);
    change();
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, [query]);
  return on;
}
