import { useEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import {
  askText, autoCovers, coversOnPhoto, hideAgain, HIDE_SAID, type HideSaid, cancelText, waitText, coveredLine, reading, readText, screenCovers, screenHasText, textMemory, unreadLabel, withCovers, withoutCovers, TOO_MANY_LINE, hideFound,
  type CoverFound, type TextRead,
} from "./textRead";

/** How often to look again while the server hasn't read the photo yet: reads run when it's idle. */
const POLL_MS = 4000;
const IDLE_POLL_MS = 15000;

export type ScreenNote = { kind: "ask" } | { kind: "blurring" } | { kind: "nothing" } | { kind: "failed" };

/**
 * Private details found on a photo (UX Items §4, §4.1). Serials, IMEIs and names the server is sure of are
 * covered by default as mosaics, one undo step, and named on a chip that can show them again. Text on a screen
 * gets a note instead: Retake first, Blur the text, or Keep as is. Warn, never block.
 */
export function useTextRead({ photoKey, imageId, state, photo, round = 0, onEdit, onEnd, onStart }: {
  photoKey: string;
  imageId?: string;
  state: EditState;
  photo?: { width: number; height: number };
  /** Another number: read afresh, as on opening. */
  round?: number;
  onEdit: (next: EditState) => void;
  onEnd: () => void;
  /**
   * Serials hidden by themselves on opening are part of the photo's starting look, not an Undo step: Undo never
   * takes them off silently (after a retake, Undo is the retake's). True when taken so; else they're a step.
   */
  onStart?: (next: EditState) => boolean;
}) {
  const [text, setText] = useState<TextRead>();
  const [screen, setScreen] = useState<ScreenNote>();
  const [asking, setAsking] = useState(false);
  // Hide serials asked for, still reading: shown as a note with Cancel
  const [hiding, setHiding] = useState(false);
  // Found more parts than one photo can hide: none added, Save held until the seller looks
  const [tooMany, setTooMany] = useState(false);
  const [hideSaid, setHideSaid] = useState<HideSaid>();
  useEffect(() => {
    if (!hideSaid) return;
    const timer = setTimeout(() => setHideSaid(undefined), 5000);
    return () => clearTimeout(timer);
  }, [hideSaid]);
  // The server's estimate and when it came, counted down here (its clock may differ from this device's)
  const [eta, setEta] = useState<{ seconds: number; at: number }>();
  const [now, setNow] = useState(() => Date.now());
  const cancelled = useRef(false);
  const memory = useRef(textMemory(photoKey));
  const latest = useRef({ state, onEdit, onEnd, photo, onStart });
  latest.current = { state, onEdit, onEnd, photo, onStart };

  const take = (t: TextRead) => {
    setText(t);
    setEta(reading(t) && typeof t.estimate_seconds === "number" ? { seconds: t.estimate_seconds, at: Date.now() } : undefined);
  };

  const apply = (next: EditState | undefined) => {
    if (!next) return setTooMany(true);
    if (next === latest.current.state) return;
    latest.current.onEnd();
    latest.current.onEdit(next);
    latest.current.onEnd();
  };

  // Reads on open, and again while the server is still to read it
  useEffect(() => {
    memory.current = textMemory(photoKey);
    setText(undefined);
    setEta(undefined);
    setScreen(undefined);
    setHiding(false);
    setTooMany(false);
    if (!imageId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      try {
        const t = await readText(imageId);
        if (stopped) return;
        take(t);
        if (reading(t) || t.status === "none") timer = setTimeout(() => void look(), reading(t) ? POLL_MS : IDLE_POLL_MS);
      } catch (err) {
        // A server without the text check (404) says nothing; a dropped connection tries again later
        if (!stopped && !(err instanceof ApiError && err.status === 404)) timer = setTimeout(() => void look(), IDLE_POLL_MS);
      }
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [photoKey, imageId, round]);

  // Covered by default, once a photo on this device: a seller who showed one again isn't overruled
  useEffect(() => {
    const size = latest.current.photo;
    if (text?.status !== "done" || !size) return;
    // One already hidden in that very place (kept after a retake) is only noted
    const there = coversOnPhoto(text.cover ?? [], size, latest.current.state).map((c) => c.id).filter((id) => !memory.current.applied.has(id));
    if (there.length > 0) {
      memory.current.markApplied(there);
      memory.current = textMemory(photoKey);
    }
    const auto = autoCovers(text, size, memory.current.applied);
    if (auto.ids.length === 0) return;
    // Marked as done only once hidden: too many to add stay to do, so Save all holds the photo too
    const next = hideFound(latest.current.state, auto, memory.current.markApplied);
    memory.current = textMemory(photoKey);
    if (next && latest.current.onStart?.(next)) return;
    apply(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, photoKey]);

  // Which of the server's covers are on the photo now: the chip names them
  const size = photo;
  const shown = text?.status === "done" && size ? (text.cover ?? []).filter((c) => memory.current.applied.has(c.id)) : [];
  const onPhoto = size ? coversOnPhoto(shown, size, state) : [];

  const screenAsk = text?.status === "done" && screenHasText(text) && !memory.current.screenSeen;
  const label = text?.status === "done" && size && !memory.current.labelSeen ? unreadLabel(text, size) : undefined;

  /** Ask for a read now: for Hide serials (also covers the screen's personal lines) and Blur the text. */
  const askNow = async (withScreen: boolean): Promise<TextRead | undefined> => {
    if (!imageId) return undefined;
    setAsking(true);
    cancelled.current = false;
    try {
      let t = await askText(imageId, withScreen);
      take(t);
      for (let i = 0; i < 120 && reading(t) && !cancelled.current; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        if (cancelled.current) break;
        t = await readText(imageId);
        take(t);
      }
      if (cancelled.current) return undefined;
      take(t);
      return t;
    } catch {
      return undefined;
    } finally {
      setAsking(false);
    }
  };

  // The countdown, once a second while a read is under way
  const counting = Boolean(eta) && (reading(text) || asking);
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [counting]);
  // The clock only ticks while counting: never older than the estimate, or a fresh one would read as more time
  // A server estimate of 0 s (a busy queue it can't size yet) isn't slow: a minute stands in until that's past
  const wait = counting && eta ? waitText((eta.seconds > 0 ? eta.seconds : 60) - (Math.max(now, eta.at) - eta.at) / 1000) : undefined;

  /** Cancel a read the seller asked for (Hide serials, Blur the text): nothing is covered, nothing else changes. */
  const cancel = async () => {
    cancelled.current = true;
    setHiding(false);
    setAsking(false);
    setScreen((s) => (s?.kind === "blurring" ? undefined : s));
    if (!imageId) return;
    try {
      take(await cancelText(imageId));
    } catch {
      // Offline: the read finishes by itself and nothing is applied, as it was cancelled here
    }
  };

  return {
    /** "about 30 s" while a read is under way and the server said how long. */
    wait,
    /** Hide serials is reading: the note with Cancel. */
    hiding,
    /** The line when the parts found didn't fit (none were added), until the photo changes. */
    tooMany: tooMany ? TOO_MANY_LINE : undefined,
    /** Not read yet (the server reads on its own only when idle): a single Save waits for it, and asks for it. */
    unread: !!imageId && (text === undefined || text.status === "none"),
    /** Save opened: the read is asked for now if it hasn't started, so Save never offers a file before it. */
    readForSave: () => {
      if (!imageId || asking || (text !== undefined && text.status !== "none")) return;
      void askNow(false);
    },
    /** What Hide serials found, said for a few seconds: it always says something. */
    hideSaid: hideSaid && HIDE_SAID[hideSaid],
    cancel,
    /** Being read now (queued or running): Save waits for it. Not while the server only reads when idle. */
    checking: reading(text) || asking,
    /** "Serial and device name covered", while any of them is on the photo. */
    covered: onPhoto.length > 0 ? coveredLine(onPhoto.map((c) => c.kind)) : undefined,
    /** Show what was covered again (after the seller confirms). */
    showCovered: () => {
      if (!size) return;
      apply(withoutCovers(latest.current.state, autoCovers({ status: "done", cover: onPhoto }, size, new Set(), true).covers));
    },
    coveredKinds: onPhoto.map((c) => c.kind) as CoverFound["kind"][],
    /** The screen note, until answered. */
    screen: screen ?? (screenAsk ? { kind: "ask" as const } : undefined),
    asking,
    /** Blur the text: every line on the screen, as mosaics, so the screen still shows it's on. */
    blurScreen: async () => {
      setScreen({ kind: "blurring" });
      const t = await askNow(true);
      if (cancelled.current) return;
      const size = latest.current.photo;
      if (!t || t.status !== "done" || !size) return setScreen({ kind: "failed" });
      const covers = screenCovers(t, size);
      if (covers.length === 0) return setScreen({ kind: "nothing" });
      memory.current.markScreenSeen();
      memory.current = textMemory(photoKey);
      apply(withCovers(latest.current.state, covers));
      setScreen(undefined);
    },
    /** Keep as is, or Retake: not asked again for this photo. */
    endScreen: () => {
      memory.current.markScreenSeen();
      memory.current = textMemory(photoKey);
      setScreen(undefined);
      setText((t) => (t ? { ...t } : t));
    },
    /** A label read too poorly to check: its corners, in photo fractions, for Look now. */
    label,
    /** Look now (it stays answered) or Got it. */
    endLabel: () => {
      memory.current.markLabelSeen();
      memory.current = textMemory(photoKey);
      setText((t) => (t ? { ...t } : t));
    },
    /** ⋯ Hide serials: read now and cover what's found. */
    hideSerials: async () => {
      setHiding(true);
      const t = await askNow(false);
      setHiding(false);
      if (cancelled.current) return;
      const size = latest.current.photo;
      if (t?.status !== "done" || !size) return setHideSaid("failed");
      const asked = hideAgain(t, size, latest.current.state);
      if (asked.ids.length === 0) return setHideSaid(asked.said);
      const next = hideFound(latest.current.state, asked, memory.current.markApplied);
      // Too many to add: the too-many line says so, not "Serial hidden."
      if (next) setHideSaid(asked.said);
      memory.current = textMemory(photoKey);
      apply(next);
    },
  };
}
