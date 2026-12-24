import { useEffect, useRef, useState } from "react";
import type { EditState } from "../editor/editState";
import { ApiError } from "../lib/http";
import {
  askText, autoCovers, coveredLine, missingCovers, reading, readText, screenCovers, screenHasText, textMemory, unreadLabel, withCovers, withoutCovers,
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
export function useTextRead({ photoKey, imageId, state, photo, onEdit, onEnd }: {
  photoKey: string;
  imageId?: string;
  state: EditState;
  photo?: { width: number; height: number };
  onEdit: (next: EditState) => void;
  onEnd: () => void;
}) {
  const [text, setText] = useState<TextRead>();
  const [screen, setScreen] = useState<ScreenNote>();
  const [asking, setAsking] = useState(false);
  const memory = useRef(textMemory(photoKey));
  const latest = useRef({ state, onEdit, onEnd, photo });
  latest.current = { state, onEdit, onEnd, photo };

  const apply = (next: EditState) => {
    if (next === latest.current.state) return;
    latest.current.onEnd();
    latest.current.onEdit(next);
    latest.current.onEnd();
  };

  // Reads on open, and again while the server is still to read it
  useEffect(() => {
    memory.current = textMemory(photoKey);
    setText(undefined);
    setScreen(undefined);
    if (!imageId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      try {
        const t = await readText(imageId);
        if (stopped) return;
        setText(t);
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
  }, [photoKey, imageId]);

  // Covered by default, once a photo on this device: a seller who showed one again isn't overruled
  useEffect(() => {
    const size = latest.current.photo;
    if (text?.status !== "done" || !size) return;
    const auto = autoCovers(text, size, memory.current.applied);
    if (auto.ids.length === 0) return;
    memory.current.markApplied(auto.ids);
    memory.current = textMemory(photoKey);
    apply(withCovers(latest.current.state, auto.covers));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, photoKey]);

  // Which of the server's covers are on the photo now: the chip names them
  const size = photo;
  const shown = text?.status === "done" && size ? (text.cover ?? []).filter((c) => memory.current.applied.has(c.id)) : [];
  const onPhoto = size ? shown.filter((c) => {
    const [cover] = autoCovers({ status: "done", cover: [c] }, size, new Set()).covers;
    return (state.covers ?? []).some((d) => Math.abs(d.x - cover.x) < 1e-6 && Math.abs(d.y - cover.y) < 1e-6 && Math.abs(d.width - cover.width) < 1e-6);
  }) : [];

  // A cover shown on purpose that is back on the photo (Undo of Show) is expected again
  const backOn = onPhoto.filter((c) => memory.current.shown.has(c.id)).map((c) => c.id).join(",");
  useEffect(() => {
    if (!backOn) return;
    memory.current.unmarkShown(backOn.split(","));
    memory.current = textMemory(photoKey);
  }, [backOn, photoKey]);

  // Put on, not shown again by the seller, and gone (an Undo, or anything else): said, and Save asks first
  const missing = missingCovers(text, size, state, memory.current);
  const coversOf = (found: typeof missing) => (size ? autoCovers({ status: "done", cover: found }, size, new Set()).covers : []);

  const screenAsk = text?.status === "done" && screenHasText(text) && !memory.current.screenSeen;
  const label = text?.status === "done" && size && !memory.current.labelSeen ? unreadLabel(text, size) : undefined;

  /** Ask for a read now: for Hide serials (also covers the screen's personal lines) and Blur the text. */
  const askNow = async (withScreen: boolean): Promise<TextRead | undefined> => {
    if (!imageId) return undefined;
    setAsking(true);
    try {
      let t = await askText(imageId, withScreen);
      for (let i = 0; i < 120 && reading(t); i++) {
        await new Promise((r) => setTimeout(r, 1000));
        t = await readText(imageId);
      }
      setText(t);
      return t;
    } catch {
      return undefined;
    } finally {
      setAsking(false);
    }
  };

  return {
    /** Being read now (queued or running): Save waits for it. Not while the server only reads when idle. */
    checking: reading(text) || asking,
    /** "Serial and device name covered", while any of them is on the photo. */
    covered: onPhoto.length > 0 ? coveredLine(onPhoto.map((c) => c.kind)) : undefined,
    /** Show what was covered again (after the seller confirms). */
    showCovered: () => {
      if (!size) return;
      // Chosen: no longer expected, so it's never called missing
      memory.current.markShown(onPhoto.map((c) => c.id));
      memory.current = textMemory(photoKey);
      apply(withoutCovers(latest.current.state, autoCovers({ status: "done", cover: onPhoto }, size, new Set()).covers));
    },
    /** Serial covers that were undone or lost, not shown on purpose: the photo mustn't save without them unasked. */
    missing: missing.length > 0,
    /** Cover it again: the missing ones back on, one undo step. */
    coverAgain: () => apply(withCovers(latest.current.state, coversOf(missingCovers(text, size, latest.current.state, memory.current)))),
    coveredKinds: onPhoto.map((c) => c.kind) as CoverFound["kind"][],
    /** The screen note, until answered. */
    screen: screen ?? (screenAsk ? { kind: "ask" as const } : undefined),
    asking,
    /** Blur the text: every line on the screen, as mosaics, so the screen still shows it's on. */
    blurScreen: async () => {
      setScreen({ kind: "blurring" });
      const t = await askNow(true);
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
      const t = await askNow(false);
      const size = latest.current.photo;
      if (t?.status !== "done" || !size) return;
      const asked = autoCovers(t, size, memory.current.applied, true);
      if (asked.ids.length === 0) return;
      memory.current.markApplied(asked.ids);
      memory.current = textMemory(photoKey);
      apply(withCovers(latest.current.state, asked.covers));
    },
  };
}
