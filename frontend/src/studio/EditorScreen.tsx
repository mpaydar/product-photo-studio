import { useTextRead } from "./useTextRead";
import { CoveredChip, LabelNote, ReadingNote, ScreenTextNote } from "./PrivacyNotes";
import { postJson } from "../lib/http";
import { autoBackdrop, cutoutMap, EDGE_WIDTH, edgeOffer, outlineLuminance, NUDGE_AFTER, NUDGE_KEY, stretchBands } from "./edge";
import { requestFocus } from "./zoom";
import { edgeResultHolds, type EdgeStep } from "./edgeResult";
import { useEdge, type EdgePhase } from "./useEdge";
import { createPortal } from "react-dom";
import { countRicher, firesOn, lightUntouched, richerMark, setRicherMark, withRicherDarks } from "./richerAuto";
import { DESK, LAND, useMedia, WIDE } from "../lib/screen";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { dropEmptyText, type EditState } from "../editor/editState";
import { turnedSize } from "../editor/geometry";
import { layOutTexts, loadFonts, Renderer, type Picture } from "../editor/render";
import { change, endGroup, mapHistory, redo, startHistory, undo } from "../lib/history";
import { EditSaver, RETAKEN, isPlainLook, loadLocalEdit, localEdit, meetSince, startState, type HiddenParts, type Question, type Versions, type Which } from "./edits";
import { HiddenPartsChoice } from "./HiddenPartsChoice";
import { onlyLook } from "./samePicture";
import { forgetFinds } from "./textRead";
import { VersionChoice } from "./VersionChoice";
import { whatShows } from "./versions";
import { usePhotos, type StudioPhoto } from "./photos";
import { progressLine } from "./progress";
import { ProgressBar } from "./ProgressBar";
import { usePictures } from "./usePictures";
import { Cards } from "../listing/Cards";
import { DraftSheet } from "../listing/DraftSheet";
import { CARDS } from "../listing/listing";
import { useListings } from "../listing/listings";
import { emptyListing, itemName, nextStep, readiness } from "../listing/listing";
import { LooksPanel } from "./LooksPanel";
import { SaveSheet } from "./SaveSheet";
import { photoUrl } from "./server";
import { Stage, type BrushSettings, type StageEdge } from "./Stage";
import { CheckCard, ConfirmLine, CoveredNote, TapMessage, type FixMode, EdgeMessage, EdgeCheckLine, EdgeNudge } from "./TapPanel";
import { useTaps } from "./useTaps";
import { landCutout } from "./cutout";
import { retakeBlocked, retakePhoto, retakeText, undoRetake, undoTarget, useRetakes } from "./retake";
import { ToolPanel } from "./ToolPanel";
import { carriedSetting, noteSetting, noteTool, startTool, TOOLS, type ToolName } from "./tools";
import { readRules } from "../collage/SaveCollageSheet";
import { brokenTexts, lastMarket, ruleLine, type RulesList } from "../collage/rules";
import { photoMarket } from "./saving";
import { Button, buttonClass, Icon, IconButton, Ring } from "./ui";
import { SwitchingStage, usePhotoSwitch, type PhotoSwitch } from "./PhotoSwitch";
import { RuleWhy } from "../collage/RuleBox";
import { nextBrushSize, shortcutFor } from "./shortcuts";
import { ShortcutHint, ShortcutsSheet, touchOnly } from "./ShortcutsSheet";
import { applyLook, LOOKS } from "../editor/looks";
import { washBackground, washOf } from "./wash";
import { useEbayTipShowing } from "./EbaySizeTip";


/** `from` is the collage this photo was opened from, to go back to. */
export function EditorScreen({ photo, from }: { photo: StudioPhoto; from?: string }) {
  const { retry, keepBackground, setThumb, unreadable, remove, retakenElsewhere } = usePhotos();
  const listingEntry = useListings((s) => s.entries[photo.key]);
  // The small ring on Listing (Spotlight §4)
  const photoReady = photo.status === "ready" && !!photo.cutoutRevision;
  const ready = readiness(listingEntry?.listing ?? emptyListing(), photoReady);
  const next = nextStep(listingEntry?.listing ?? emptyListing(), photoReady);
  // The sheet's readiness row: tall phones only, where the stage keeps its 60% (Spotlight §5.1)
  const tall = useMedia("(min-height: 700px)");
  // A real computer screen (the CSS 'desk' variant)
  const desk = useMedia(DESK);
  const tipShowing = useEbayTipShowing();
  const [cardsHidden, setCardsHidden] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const listingInPanel = desk && draftOpen;
  // Back to the tool, and focus back on the Listing pill
  const closeListing = () => {
    setDraftOpen(false);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('header button[aria-label="Listing draft"]')?.focus());
  };
  const retentionHours = useListings((s) => s.retentionHours);
  useEffect(() => useListings.getState().readRules(), []);
  // Whether this browser had its own copy when the editor opened: without one, Save waits for the server's
  const hadLocal = useRef<boolean>(undefined);
  const [history, setHistory] = useState(() => {
    const local = localEdit(photo.key);
    // A start look the old autosave left unsent is not this browser's copy of anything
    hadLocal.current = !!local && !(local.unsent && isPlainLook(local.state));
    return startHistory<EditState>(loadLocalEdit(photo.key) ?? startState());
  });
  /** What the editor opened with: a change since then is the seller's, anything else is the server's to give. */
  const opened = useRef(history.present);
  const state = history.present;
  const [original, setOriginal] = useState<Picture>();
  const [cutout, setCutout] = useState<Picture>();
  // Richer darks goes on by itself once when rule B fires: a step in the history, with a chip to take it off
  const [autoRicher, setAutoRicher] = useState(false);
  /** The state the automatic step made, to tell it from the seller's own edits. */
  const autoStep = useRef<EditState>(undefined);
  const [backdrop, setBackdrop] = useState<{ id: string; picture: Picture }>();
  const [problem, setProblem] = useState<string>();
  const [fontsReady, setFontsReady] = useState(false);
  // Next/previous photo keeps the open tool, so ten photos in Light need Light opened once
  const [tool, setTool] = useState<ToolName>(() =>
    startTool(photo.status === "uploading" || photo.status === "waiting" || photo.status === "removing" || (Boolean(photo.cutoutRevision) && !photo.stopped)));
  useEffect(() => noteTool(tool), [tool]);
  const [comparing, setComparing] = useState(false);
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const [brush, setBrush] = useState<BrushSettings>(() => carriedSetting("brush", { mode: "erase", size: 36 }));
  useEffect(() => noteSetting("brush", brush), [brush]);
  const [cropShape, setCropShape] = useState<number>();
  const [selectedText, setSelectedText] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [touching, setTouching] = useState(false);
  const [fixMode, setFixMode] = useState<FixMode>(() => carriedSetting<FixMode>("fixMode", "tap"));
  useEffect(() => noteSetting("fixMode", fixMode), [fixMode]);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpFrom = useRef<HTMLElement | null>(null);
  const { key, imageId, file, cutoutRevision, width, height } = photo;
  // The quick listing cards use the wait for the first cutout; a photo opened when ready doesn't ask
  useEffect(() => {
    if (photo.status !== "ready") useListings.getState().start(key);
    // Only when the photo opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Answers given while uploading go once the server has the photo; a draft made elsewhere is read
  useEffect(() => {
    if (!imageId) return;
    void useListings.getState().load(key, imageId).then(() => useListings.getState().flush(key, imageId));
  }, [key, imageId]);
  const askStop = useListings((s) => s.askStopFor === key);
  // The picture this editor shows. The list may already know a newer one; what's on the screen is still this one
  const shownPicture = useRef(photo.picture);
  shownPicture.current ??= photo.picture;
  const onRetaken = () => {
    setSaving(false);
    useRetakes.getState().set(key, { kind: "problem", text: RETAKEN });
    void retakenElsewhere(key); // The editor starts afresh on the new photo
  };
  // The picked file, shown at once while the editor decodes it
  const [localUrl, setLocalUrl] = useState<string>();
  useEffect(() => {
    if (!file) return setLocalUrl(undefined);
    const url = URL.createObjectURL(file);
    setLocalUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const cardsShown = (!!listingEntry?.open || askStop) && !cardsHidden;
  const cardsLeft = listingEntry ? CARDS.filter((c) => !listingEntry.listing.cards_done.includes(c)).length : 0;
  const askAgain = () => {
    useListings.getState().reopen(key);
    setCardsHidden(false);
    setDraftOpen(false);
  };
  // At once: Home then offers Undo for a few seconds, and the listing draft goes only after that
  const deleteNow = () => {
    // The last change is sent first, so Undo brings it back on every device; nothing is sent after the delete
    // (it would answer "not found"). Home shows at once
    const s = saver.current;
    saveNow.current();
    const sent = (async () => {
      try {
        await Promise.race([s?.flush(), new Promise((r) => setTimeout(r, 4000))]);
      } finally {
        s?.stop();
      }
    })();
    window.location.hash = "/";
    void remove(key, sent);
  };
  // The picked file shows at once; after a reload the photo comes from the server
  const openPicture = usePictures(setProblem);
  const source = file ?? (imageId ? photoUrl(imageId, { preview: true }) : undefined);
  useEffect(() => {
    if (!source) return;
    return openPicture("original", source, width && height ? { width, height } : undefined, setOriginal, (err) => {
      // A picked file that isn't a picture never opens an empty editor
      if (file) {
        unreadable(key);
        window.location.hash = "/";
      } else setProblem(err.message);
    });
  }, [source, width, height, openPicture]);

  // The edit's own cutout, which taps change; the photo's until the edit has one
  const shownRevision = state.source.cutoutRevision ?? cutoutRevision;
  useEffect(() => {
    if (!imageId || !shownRevision) return;
    return openPicture("cutout", photoUrl(imageId, { revision: shownRevision, preview: true }), width && height ? { width, height } : undefined, setCutout, (err) => setProblem(err.message));
  }, [imageId, shownRevision, width, height, openPicture]);

  useEffect(() => {
    if (!cutout || !state.source.removeBackground) return;
    let mark = richerMark(key);
    if (!mark) {
      mark = firesOn(cutout) ? "apply" : "checked";
      setRicherMark(key, mark);
    }
    if (mark !== "apply") return;
    // Once only: taken off, it isn't put back. Not when the seller has already changed Light
    setRicherMark(key, "applied");
    if (!lightUntouched(state)) return;
    setHistory((h) => {
      if (!lightUntouched(h.present)) return h;
      const next = endGroup(change(h, withRicherDarks(h.present, true), "richer-auto"));
      autoStep.current = next.present;
      return next;
    });
    setAutoRicher(true);
    countRicher("applied");
    // When the cutout arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutout, key, state.source.removeBackground]);
  const undoRicher = () => {
    setHistory((h) => endGroup(change(h, withRicherDarks(h.present, false), "richer-off")));
    setAutoRicher(false);
    countRicher("undone");
  };

  // Waits for the finger to lift, because a drag in progress would put the old photo back
  useEffect(() => {
    if (!cutout || !cutoutRevision || touching) return;
    // Not an edit of its own, so undo never brings the background back by surprise
    setHistory((h) => mapHistory(h, (s) => landCutout(s, cutoutRevision)));
    // Also after edits from another device were opened, which may not know this cutout
  }, [cutout, cutoutRevision, touching, state.source.cutoutRevision]);

  const backdropId = state.background.kind === "image" ? state.background.imageId : undefined;
  useEffect(() => {
    if (!backdropId) return;
    return openPicture("backdrop", photoUrl(backdropId, { preview: true }), undefined, (picture) => setBackdrop({ id: backdropId, picture }),
      () => setProblem("Your background picture is no longer available. Please choose another."));
  }, [backdropId, openPicture]);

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
  // A text left empty goes when it is no longer chosen (Done, another tool, another text): no layer, no step
  const chosenText = useRef<string>(undefined);
  useEffect(() => {
    const was = chosenText.current;
    chosenText.current = tool === "text" ? selectedText : undefined;
    if (was && was !== chosenText.current) setHistory((h) => dropEmptyText(h, was));
  }, [tool, selectedText]);

  const usesCutout = state.source.removeBackground;
  const picture = usesCutout ? cutout : original;
  // While a chosen background loads, the photo shows without it
  const backdropReady = backdropId === undefined || backdrop?.id === backdropId;
  const pictures = picture && { photo: picture, original, background: backdropReady ? backdrop?.picture : undefined };
  const shown: EditState = backdropReady ? state : { ...state, background: { kind: "transparent" } };
  // The stage's wash comes from the cutout's colours, once per photo; the whole photo gets the plain base
  const wash = washBackground(cutout ? washOf(cutout, `${key}.${photo.cutoutRevision ?? 0}`) : { glows: [] });

  // ---- eBay's rule on added text (ux-marketplace-rules §7): a note once per photo, then a marker ----
  const [rules, setRules] = useState<RulesList>();
  useEffect(() => void readRules().then(setRules), []);
  const textKey = JSON.stringify(state.texts.map((t) => t.text));
  // A text counts once it is finished: not selected, or 2 seconds after typing stops
  // (quiet for 2 seconds at these very words, so the render right after "Add text" doesn't count)
  const [quietFor, setQuietFor] = useState(textKey);
  useEffect(() => {
    const timer = setTimeout(() => setQuietFor(textKey), 2000);
    return () => clearTimeout(timer);
  }, [textKey]);
  const settled = quietFor === textKey || !selectedText;
  const ruleBreaks = settled ? brokenTexts(state.texts.map((t) => t.text), rules, photoMarket(state, lastMarket())).filter((b) => b.rule.source === "official") : [];
  const seenKey = `studio.ruleNotes.${key}`;
  const [seenRules] = useState(() => {
    try { return new Set<string>(JSON.parse(localStorage.getItem(seenKey) ?? "[]") as string[]); } catch { return new Set<string>(); }
  });
  const [openRule, setOpenRule] = useState<string>();
  // One note at a time: the next rule's note waits until this one is closed
  const firstNewRule = openRule && ruleBreaks.some((b) => b.rule.id === openRule) ? undefined : ruleBreaks.find((b) => !seenRules.has(b.rule.id))?.rule.id;
  useEffect(() => {
    if (!firstNewRule) return;
    seenRules.add(firstNewRule);
    try { localStorage.setItem(seenKey, JSON.stringify([...seenRules])); } catch { /* only the note's memory is lost */ }
    setOpenRule(firstNewRule);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstNewRule]);
  const ruleNote = ruleBreaks.find((b) => b.rule.id === openRule);
  const notice = ruleNote && (
    <div role="status" className="rounded-control note-card px-3 py-2 text-sm space-y-1">
      <p><span className="font-semibold text-warn"><Icon name="warn" className="inline size-4 -mt-0.5 mr-1" />{ruleLine(ruleNote)}</span> {ruleNote.what}<RuleWhy rule={ruleNote.rule} /></p>
      <div className="flex items-center gap-x-3 whitespace-nowrap">
        <button type="button" className="min-h-11 font-semibold underline underline-offset-2 rounded outline-none focus-visible:ring-2 ring-accent" onClick={() => { setOpenRule(undefined); setSaving(true); }}>Make an eBay-safe copy</button>
        <a href={ruleNote.rule.url} target="_blank" rel="noopener noreferrer" className="min-h-11 inline-flex items-center underline underline-offset-2 rounded outline-none focus-visible:ring-2 ring-accent">Read the rule</a>
        <button type="button" className="min-h-11 min-w-11 ml-auto font-semibold rounded outline-none focus-visible:ring-2 ring-accent" onClick={() => setOpenRule(undefined)}>Got it</button>
      </div>
    </div>
  );

  const saver = useRef<EditSaver>(null);
  // The server's edits: until they're in, nothing is saved, sent or shared, so the start look never goes over them.
  // Failed with no copy here: what shows may lack its hidden parts, so Save waits
  const [editsLoad, setEditsLoad] = useState<"loading" | "loaded" | "failed">("loading");
  const editsNow = useRef(editsLoad);
  editsNow.current = editsLoad;
  const editsFailed = editsLoad === "failed";
  const editsHeld = editsLoad !== "loaded";
  const [loadTry, setLoadTry] = useState(0);
  // Changed on another device too: said once, with what was kept
  const [twoPlaces, setTwoPlaces] = useState<string>();
  const historyNow = useRef(history);
  historyNow.current = history;
  // Two versions that can't be combined: Save waits until the seller keeps one. Undo of that asks again
  const [versions, setVersions] = useState<Versions>();
  const [choosing, setChoosing] = useState(false);
  const [keptOne, setKeptOne] = useState<{ which: Which; versions: Versions; before: typeof history; state: EditState }>();
  // Hidden parts that may have been made for an earlier picture: the same hold and place, another question
  const [parts, setParts] = useState<HiddenParts>();
  // The new picture's cutout is still being made: loaded again once it's there
  const [waitsForCutout, setWaitsForCutout] = useState(false);
  // Read for serials again after an answer about hidden parts
  const [readRound, setReadRound] = useState(0);
  const askVersion = (question: Question) => {
    // Remembered beyond this editor: Home makes no file of the photo until it's answered
    if (question.kind === "versions") saver.current?.hold(question.here, question.there);
    // About an earlier picture's look: what's asked about comes on screen, and Undo never goes back to the other picture's
    const looked = question.kind === "hiddenParts" ? question.state : question.readAgain && question.here;
    if (looked) setHistory((h) => (h.present === looked ? h : startHistory(looked)));
    editsNow.current = "failed";
    setEditsLoad("failed");
    setKeptOne(undefined);
    setVersions(question.kind === "versions" ? question : undefined);
    setParts(question.kind === "hiddenParts" ? question : undefined);
    setChoosing(true);
  };
  // The look was replaced for another picture's: finds hidden in the one before are hidden in this one too
  const readAgain = () => {
    forgetFinds(key);
    setReadRound((n) => n + 1);
  };
  const answerParts = async (keep: boolean): Promise<boolean> => {
    // With what was hidden since it was asked
    const asked = historyNow.current.present;
    const got = await saver.current!.keep({ ...parts!, state: asked }, keep ? asked : onlyLook(asked));
    setParts(undefined);
    setChoosing(false);
    if (got.again || got.reload) {
      setLoadTry((n) => n + 1);
      return false;
    }
    opened.current = got.state;
    setHistory(startHistory(got.state));
    editsNow.current = "loaded";
    setEditsLoad("loaded");
    readAgain();
    return false;
  };
  const keepVersion = async (which: Which): Promise<boolean> => {
    const before = historyNow.current;
    // What's on screen is this version, also with a step made since it was asked
    const both = { ...versions!, here: before.present };
    const got = await saver.current!.keep(versions!, both[which]);
    if (got.again) {
      setVersions({ ...got.again, here: versions!.here });
      return true;
    }
    if (got.reload) {
      setVersions(undefined);
      setLoadTry((n) => n + 1);
      return false;
    }
    opened.current = got.state;
    if (got.state !== both.here) setHistory(startHistory(got.state));
    editsNow.current = "loaded";
    setEditsLoad("loaded");
    setChoosing(false);
    setVersions(undefined);
    if (both.readAgain) readAgain();
    // Retaken elsewhere: the new photo shows, and there's nothing left to choose
    if (got.note) setTwoPlaces(got.note);
    else setKeptOne({ which, versions: both, before, state: both[which] });
    return false;
  };
  useEffect(() => {
    if (!imageId) return;
    const next = new EditSaver(key, imageId, setProblem, shownPicture.current);
    saver.current = next;
    // Another tab saved this photo: taken whole when nothing changed here, else met; hidden anywhere stays hidden
    next.onMet = (met, whole, note) => {
      opened.current = met;
      if (note) setTwoPlaces(note);
      setHistory((h) => (whole ? startHistory(met) : change(h, met)));
    };
    let current = true;
    next.onChoice = (question) => current && askVersion(question);
    next.onRetaken = () => current && onRetaken();
    setEditsLoad("loading");
    setVersions(undefined);
    setParts(undefined);
    void next.load(hadLocal.current).then(({ state: newer, server, note, question, whole, retaken, waiting, failed }) => {
      if (!current || retaken) return;
      setWaitsForCutout(waiting === true);
      if (waiting) {
        editsNow.current = "failed";
        return setEditsLoad("failed");
      }
      if (question) {
        // Left open before, about a version that isn't the copy here (another tab's is): that version comes back
        if (question.kind === "versions" && !question.readAgain) {
          const { here } = question, copy = localEdit(key)?.state;
          if (JSON.stringify(here) !== JSON.stringify(copy)) setHistory((h) => change(h, here));
        }
        return askVersion(question);
      }
      if (!newer) {
        editsNow.current = failed ? "failed" : "loaded";
        return setEditsLoad(editsNow.current);
      }
      if (whole) {
        // What was on screen is of another picture: nothing of it is met with this look, nor kept as a step
        opened.current = newer;
        setHistory(startHistory(newer));
        if (note) useRetakes.getState().set(key, { kind: "problem", text: note });
        editsNow.current = "loaded";
        readAgain();
        return setEditsLoad("loaded");
      }
      const h = historyNow.current;
      const onlyAuto = h.past.length === 1 && autoStep.current === h.present;
      if (h.past.length !== 0 && !onlyAuto) {
        // Already editing here: what's on screen stays, with what was hidden on the other device too. Never saved
        // over the other device's hidden parts in silence
        const met = meetSince(opened.current, h.present, server ?? newer);
        if (!met) return askVersion({ kind: "versions", here: h.present, there: newer });
        if (met.note) setTwoPlaces(met.note);
        if (met.state !== h.present) setHistory((now) => (now === h ? change(now, met.state) : now));
        opened.current = server ?? newer;
        return setEditsLoad("loaded");
      }
      const from = opened.current;
      opened.current = newer;
      setEditsLoad("loaded");
      if (note) setTwoPlaces(note);
      // Richer darks put on by itself doesn't count as starting: the newer edit comes in, and gets it if its Light is untouched
      setHistory((h) => {
        const onlyAuto = h.past.length === 1 && autoStep.current === h.present;
        // Started editing in the meantime: met as above, never replaced
        if (h.past.length !== 0 && !onlyAuto) {
          const met = meetSince(from, h.present, server ?? newer);
          if (!met) queueMicrotask(() => current && askVersion({ kind: "versions", here: h.present, there: newer }));
          return met && met.state !== h.present ? change(h, met.state) : h;
        }
        if (!onlyAuto || !lightUntouched(newer)) return startHistory(newer);
        const next = endGroup(change(startHistory(newer), withRicherDarks(newer, true), "richer-auto"));
        autoStep.current = next.present;
        return next;
      });
    });
    return () => {
      current = false;
    };
  }, [key, imageId, loadTry]);
  useEffect(() => {
    // Asked again until it's there, or known not to come: then the edits open without one. Counted from the answer, not
    // from the request: on a slow connection the next one would throw away each answer before it came
    if (!waitsForCutout || editsLoad === "loading") return;
    const timer = setTimeout(() => setLoadTry((n) => n + 1), 3000);
    return () => clearTimeout(timer);
  }, [waitsForCutout, editsLoad]);

  // Saves the edits and a small picture for the start screen, shortly after the last change
  const thumbRenderer = useRef<Renderer>(null);
  const saveNow = useRef(() => {});
  saveNow.current = () => {
    // Opening is never a change: nothing goes out before the server's edits are in (also on hide, leaving or a switch)
    if (imageId && (versions || parts)) saver.current?.hold(state);
    if (!imageId || editsNow.current !== "loaded") return;
    saver.current?.save(state);
    if (!pictures) return;
    thumbRenderer.current ??= new Renderer();
    const canvas = document.createElement("canvas");
    thumbRenderer.current.render(canvas, fontsReady ? shown : { ...shown, texts: [] }, pictures, { maxSide: 320 });
    setThumb(key, canvas.toDataURL("image/webp", 0.8));
  };
  const switcher = usePhotoSwitch(photo, from, () => saveNow.current());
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

  // Keyboard shortcuts (quick wins A2); next and previous photo are PhotoSwitch's. Never in a field or under a sheet.
  const sheetOpen = saving || (draftOpen && !listingInPanel) || helpOpen;
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    const shortcut = sheetOpen ? undefined : shortcutFor(e);
    if (!shortcut) return;
    switch (shortcut.kind) {
      case "undo":
        undoNow();
        break;
      case "redo":
        // As the header buttons: a waiting "Add 2 parts?" goes with the step
        taps.dropQuestion();
        setHistory(redo);
        break;
      case "save":
        if (pictures && imageId && !editsHeld) setSaving(true);
        break;
      case "compare":
        if (!original || !usesCutout || tool === "crop") return;
        setComparing(true);
        break;
      case "look":
        if (!original) return;
        onEnd();
        onEdit(applyLook(state, LOOKS[shortcut.index]));
        onEnd();
        break;
      case "listing":
        // L toggles the listing in the computer's panel
        if (listingInPanel) closeListing();
        else setDraftOpen(true);
        break;
      case "delete":
        // With a text chosen, Delete is about the text, never the whole photo
        if (tool === "text" && selectedText) return;
        deleteNow();
        break;
      case "brush":
        if (tool !== "touchup" || fixMode === "tap") return;
        if (fixMode === "edge") {
          const sizes = ["S", "M", "L"] as const;
          edge.setSize(sizes[Math.max(0, Math.min(2, sizes.indexOf(edge.size) + shortcut.step))]);
          return;
        }
        setBrush((b) => ({ ...b, size: nextBrushSize(b.size, shortcut.step) }));
        break;
      case "edge":
        if (tool !== "touchup" || !taps.canTap) return;
        onFixMode("edge");
        break;
      case "close":
        // The listing in the panel closes first, by itself; its questions hide the tool
        if (tool === "looks" || listingInPanel || cardsShown) return;
        openTool("looks");
        break;
      case "help":
        helpFrom.current = null;
        setHelpOpen(true);
        break;
    }
    // Also stops the browser's own Save and Back
    e.preventDefault();
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => onKey.current(e);
    // B shows the original only while it is held
    const release = (e: KeyboardEvent) => e.key.toLowerCase() === "b" && setComparing(false);
    window.addEventListener("keydown", press);
    // A key let go in another window never arrives
    const away = () => setComparing(false);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", away);
    };
  }, []);

  const wantsTaps = tool === "touchup" && fixMode === "tap" && usesCutout && Boolean(cutout);
  const taps = useTaps({ photoKey: key, imageId, state, onEdit, onEnd, onUndo: () => setHistory(undo), active: wantsTaps });
  // Serials and names covered by default, screen text noted (UX Items §4)
  const privacy = useTextRead({ photoKey: key, imageId, round: readRound, state, photo: photo.width && photo.height ? { width: photo.width, height: photo.height } : undefined, onEdit, onEnd,
    // Nothing edited here yet and the edits are in: the hidden serials become the start, so the first Undo never shows them
    onStart: (next) => {
      if (editsNow.current !== "loaded" || historyNow.current.past.length > 0) return false;
      setHistory(startHistory(next));
      return true;
    } });
  // Save never offers a file before the photo is read: opening it asks for the read if it hasn't started
  const readForSave = privacy.readForSave;
  useEffect(() => {
    if (saving) readForSave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saving]);
  // Nothing to undo here, just after a retake: Undo is the retake's (the photo and its hidden parts come back whole)
  const retakeUndo = undoTarget(history.past.length, photo.undoUntil) === "retake";
  const undoNow = () => {
    taps.dropQuestion();
    const what = undoTarget(history.past.length, photo.undoUntil);
    if (what === "step") setHistory(undo);
    else if (what === "retake") void undoRetake(key, saver.current);
  };
  // Edge in Fix cutout: bands refined on the server, one undo step each
  // Against the rim's brightness: the flagged stretch's when there is one, else the whole outline's
  const stretchLight = photo.edgeCheck?.revision === state.source.cutoutRevision ? photo.edgeCheck.stretches[0]?.luminance : undefined;
  const rimLight = useMemo(() => {
    if (stretchLight !== undefined || !picture || !state.source.removeBackground) return stretchLight;
    const map = cutoutMap(picture);
    return map && outlineLuminance(map);
  }, [stretchLight, picture, state.source.removeBackground]);
  const edge = useEdge({ photoKey: key, imageId, state, photo: width && height ? { width, height } : undefined, onEdit, onEnd, autoBackdrop: autoBackdrop(rimLight) });
  // An Edge result goes at the next edit or tool: its Undo is for the refine only
  const edgeShown = useRef<{ phase: EdgePhase; step: EdgeStep }>(undefined);
  const lastStep = history.past.at(-1);
  useEffect(() => {
    if (edge.phase.kind !== "result") return;
    const step = { before: lastStep, now: state, tool };
    if (edgeShown.current?.phase !== edge.phase) edgeShown.current = { phase: edge.phase, step };
    if (!edgeResultHolds(edgeShown.current.step, step, edge.phase.undo)) edge.dismiss();
  }, [edge, lastStep, state, tool]);
  const edging = tool === "touchup" && fixMode === "edge" && usesCutout && Boolean(cutout);
  const stageEdge: StageEdge | undefined = edging ? {
    bands: edge.bands.map((b) => ({ points: b.points, width: EDGE_WIDTH[b.size] })),
    sent: edge.sent.map((b) => ({ points: b.points, width: EDGE_WIDTH[b.size] })),
    width: EDGE_WIDTH[edge.size],
    onBand: edge.addBand,
    backdrop: edge.backdrop,
  } : undefined;
  // UX edge brush §5: several Erase or Bring back strokes along the outline suggest Edge. Once a device
  const [nudgeShown, setNudgeShown] = useState(() => {
    try {
      return localStorage.getItem(NUDGE_KEY) === "1";
    } catch {
      return true;
    }
  });
  const [nudge, setNudge] = useState(false);
  const alongStrokes = useRef(0);
  const countStroke = (along: boolean) => {
    if (!along) return;
    alongStrokes.current += 1;
    if (alongStrokes.current < NUDGE_AFTER) return;
    setNudge(true);
    setNudgeShown(true);
    try {
      localStorage.setItem(NUDGE_KEY, "1");
    } catch {
      // Storage off: shown again another visit at most
    }
  };
  const endNudge = () => setNudge(false);
  // "Check the edges": once per cutout the server flagged, when nothing else asks
  const flagged = photo.edgeCheck?.check && photo.edgeCheck.revision === state.source.cutoutRevision && state.source.removeBackground ? photo.edgeCheck : undefined;
  const [edgesAnswered, setEdgesAnswered] = useState(() => answeredEdges(key));
  const answerEdges = (choice: "check_edges" | "keep_as_is") => {
    if (!flagged) return;
    rememberEdges(key, flagged.revision);
    setEdgesAnswered(flagged.revision);
    // Counted only, to tune when it's offered: nothing about the photo or the seller
    void postJson("/api/edge-check/choices", { choice }).catch(() => {});
  };
  // The card's offer (§9.3). screen_on comes from the photo's shot once Items gives photos one; unknown until then
  const camera = window.matchMedia("(pointer: coarse)").matches;
  const edgeCard = flagged ? edgeOffer(flagged, { camera }) : { text: "" };
  // A rim round a lit screen: Bring back, zoomed to the rim (the model tends to drop it)
  const fixRim = () => {
    const rim = flagged?.stretches.find((s) => s.bright_inside);
    if (!flagged || !rim || !width || !height) return;
    answerEdges("check_edges");
    openFix();
    setFixMode("restore");
    const points = rim.points.map(([x, y]): [number, number] => [x / width, y / height]);
    requestAnimationFrame(() => requestAnimationFrame(() => requestFocus(points)));
  };
  // A low-key retake on a contrasting surface: the photo is replaced in place and keeps its look (retake.ts)
  const retakeForEdges = () => {
    if (!flagged) return;
    rememberEdges(key, flagged.revision);
    setEdgesAnswered(flagged.revision);
    askRetake();
  };
  const checkEdges = () => {
    if (!flagged || !width || !height) return;
    answerEdges("check_edges");
    openFix();
    setFixMode("edge");
    edge.prefill(stretchBands(flagged, { width, height }));
  };
  // Done, or another tool: bands still waiting for the pause run now
  const edgeNow = useRef(edge.refineNow);
  edgeNow.current = edge.refineNow;
  useEffect(() => {
    if (!edging) edgeNow.current();
  }, [edging]);
  // Any edit answers "Is this your item?" for good
  const edits = history.past.length;
  const asking = taps.confirming;
  const answerByEditing = useRef(taps.edited);
  answerByEditing.current = taps.edited;
  useEffect(() => {
    if (edits > 0 && asking) answerByEditing.current();
  }, [edits, asking]);
  // Taps only where the server can tap; otherwise Fix is the brush, as before
  const tapping = wantsTaps && taps.canTap;
  const onFixMode = (mode: FixMode) => {
    if (mode !== "tap") taps.dropQuestion();
    setFixMode(mode);
    if (mode === "erase" || mode === "restore") setBrush((b) => ({ ...b, mode }));
  };
  const retake = useRef<HTMLInputElement>(null);
  // The panel's height on a phone, so messages can sit just above it, over the photo
  const panelRef = useRef<HTMLElement>(null);
  const [panelHeight, setPanelHeight] = useState(0);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const measure = new ResizeObserver(() => setPanelHeight(panel.offsetHeight));
    measure.observe(panel);
    return () => measure.disconnect();
  }, [tool, original]);
  // On a phone there's no room beside a gap without covering the item: the note goes under the photo
  const wide = useMedia(WIDE);
  // A phone held sideways: the computer arrangement, compacted, with the notes at the top of the panel (UX §17)
  const land = useMedia(LAND);
  const [stageEl, setStageEl] = useState<HTMLElement | null>(null);
  // Until the photo opens there is no panel: the notes stay in their usual place
  const notesInPanel = land && Boolean(original);
  // UX §17: in portrait the photo keeps at least 60% of the height. Two or more notes that would take more fold
  // behind a chip, except notes marked data-keep (privacy: what buyers can read), which always stay in view.
  // Folded notes stay laid out, unseen, so the sums never depend on folding and it never flips back and forth
  const [notesEl, setNotesEl] = useState<HTMLElement | null>(null);
  const [notes, setNotes] = useState({ count: 0, folding: 0, warn: false, height: 0, kept: 0, stage: 0 });
  const [notesOpen, setNotesOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const foldable = !wide && !land && tool !== "touchup";
  const folded = foldable && notes.count >= 2 && notes.folding > 0 && notes.stage - notes.height < window.innerHeight * 0.6;
  // A privacy note that alone would leave the photo under 60%: one line, with Look now
  const compactNotes = foldable && notes.kept > 0 && notes.stage - notes.kept < window.innerHeight * 0.6;
  useEffect(() => {
    if (!notesEl || !stageEl || !foldable) return;
    const measure = () => {
      const shown = [...notesEl.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.offsetHeight > 0);
      const keptNotes = shown.filter((c) => c.matches("[data-keep]"));
      const folding = shown.filter((c) => !keptNotes.includes(c));
      const height = shown.reduce((sum, c) => sum + c.offsetHeight, 0);
      // Measured at full size (data-full-height), so the compact form doesn't undo itself
      const kept = keptNotes.reduce((sum, c) => sum + (Number(c.dataset.fullHeight) || c.offsetHeight), 0);
      // The photo's height with no notes at all: as it is, plus what sits in line with it now
      const stage = stageEl.offsetHeight + notesEl.offsetHeight;
      const warn = folding.some((c) => c.matches("[data-warn]") || c.querySelector("[data-warn]"));
      setNotes((n) => (n.count === shown.length && n.folding === folding.length && n.warn === warn && n.height === height && n.kept === kept && n.stage === stage
        ? n : { count: shown.length, folding: folding.length, warn, height, kept, stage }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(notesEl);
    watch.observe(stageEl);
    for (const c of notesEl.children) watch.observe(c);
    const children = new MutationObserver(() => {
      for (const c of notesEl.children) watch.observe(c);
      measure();
    });
    children.observe(notesEl, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      children.disconnect();
    };
  }, [notesEl, stageEl, foldable]);
  const hideNotes = () => {
    setNotesOpen(false);
    chip.current?.focus();
  };
  useEffect(() => {
    if (!folded) setNotesOpen(false);
  }, [folded]);
  // Said before asking for a photo, so nothing is lost
  const askRetake = () => {
    const blocked = retakeBlocked(photo.status, imageId);
    if (blocked) useRetakes.getState().set(key, { kind: "problem", text: blocked });
    else retake.current?.click();
  };
  const openFix = () => {
    onEnd();
    setTool("touchup");
    setFixMode("tap");
  };

  const openTool = (name: ToolName) => {
    // Picking a tool leaves the listing (the computer's panel)
    if (listingInPanel) setDraftOpen(false);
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
  const canCompare = !!original && usesCutout && tool !== "crop";
  // On phones a pill on the stage's top-right, opposite the status pill (Spotlight §2), so the header has room for the name
  const compareButton = (shape: string, label?: ReactNode) => (
    <button type="button" aria-label="Hold to see the photo before" title="Hold to see the photo before" aria-pressed={comparing}
            className={`${shape} grid place-items-center select-none touch-none outline-none focus-visible:ring-2 ring-accent ${comparing ? "text-accent bg-accent-soft" : ""}`}
            onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setComparing(true);
            }} onPointerUp={showBefore(false)} onPointerCancel={showBefore(false)} onKeyDown={(e) => (e.key === " " || e.key === "Enter") && setComparing(true)} onKeyUp={showBefore(false)} onBlur={showBefore(false)}>
            <Icon name="compare" />{label}
          </button>
  );

  // What the photo, a tap or the check has to say. On a phone held sideways, at the top of the panel, never over the photo
  const messages = (
    <>
      {/* Privacy first (UX smart camera §10), and never folded away */}
      {twoPlaces && !editsFailed && (
        <div data-keep role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11">
          <span className="mr-auto py-1.5">{twoPlaces}</span>
          <Button className="text-sm! shrink-0 px-3!" onClick={() => setTwoPlaces(undefined)}>OK</Button>
        </div>
      )}
      {versions && (
        <div data-keep role="alert" id="edits-failed" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11">
          <span className="mr-auto py-1.5 font-semibold text-warn">This photo was edited in two places.</span>
          <Button kind="primary" className="text-sm! shrink-0 px-3!" onClick={() => setChoosing(true)}>Choose version</Button>
        </div>
      )}
      {keptOne && !versions && state === keptOne.state && (
        <div data-keep role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11">
          <span className="mr-auto py-1.5">{keptOne.which === "here" ? "Kept this version." : "Kept the other version."}</span>
          <Button className="text-sm! shrink-0 px-3!" onClick={() => { setHistory(keptOne.before); askVersion(keptOne.versions); }}>Undo</Button>
        </div>
      )}
      {parts && (
        <div data-keep role="alert" id="edits-failed" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11">
          <span className="mr-auto py-1.5 font-semibold text-warn">This photo was retaken. Are these hidden parts in the right place?</span>
          <Button kind="primary" className="text-sm! shrink-0 px-3!" onClick={() => setChoosing(true)}>Check</Button>
        </div>
      )}
      {waitsForCutout && !versions && !parts && (
        <div data-keep role="status" id="edits-failed" className="flex items-center px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11">
          <span className="py-1.5 font-semibold">This photo was retaken. Its edits open once the background is removed.</span>
        </div>
      )}
      {editsFailed && !waitsForCutout && !versions && !parts && (
        <div data-keep role="alert" id="edits-failed" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 lg:px-4 py-1 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t min-h-11">
          <span className="mr-auto py-1.5 font-semibold text-warn">Couldn&apos;t load this photo&apos;s edits.</span>
          <Button kind="primary" className="text-sm! shrink-0 px-3!" onClick={() => setLoadTry((n) => n + 1)}>Try again</Button>
        </div>
      )}
      {privacy.screen && <ScreenTextNote compact={compactNotes} note={privacy.screen} wait={privacy.wait} onRetake={() => { privacy.endScreen(); askRetake(); }} onBlur={() => void privacy.blurScreen()} onKeep={privacy.endScreen} onCancel={() => void privacy.cancel()} />}
      {privacy.hiding && <ReadingNote what="Reading the photo for serials" wait={privacy.wait} onCancel={() => void privacy.cancel()} />}
      {!privacy.hiding && privacy.hideSaid && <div data-keep data-hide-said className="flex items-center px-3 lg:px-4 py-1 text-sm w-full bg-panel lg:bg-panel/95 border-t min-h-11"><span role="status" className="py-1.5">{privacy.hideSaid}</span></div>}
      {privacy.covered && <CoveredChip text={privacy.covered} onShow={privacy.showCovered} />}
      {privacy.tooMany && (
        <div data-keep role="alert" className="px-3 lg:px-4 py-2 text-sm font-semibold text-warn pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t">{privacy.tooMany}</div>
      )}
      {privacy.label && <LabelNote onLook={() => { requestFocus(privacy.label!); privacy.endLabel(); }} onDone={privacy.endLabel} />}
      {/* Phones: the stage's top row (Spotlight §2, §4). Compare, then the status, on the left; Undo on the right after the
          first edit, Redo beside it only while something can be redone */}
      {!wide && stageEl && createPortal(
        <div className="absolute inset-x-2 top-2 z-20 flex items-start gap-2 pointer-events-none">
          {canCompare && <span className="pointer-events-auto shrink-0">{compareButton("min-h-11 gap-1.5 pl-3 pr-4 rounded-full bg-panel/85 shadow-float text-[13px] font-semibold flex!", <span>Compare</span>)}</span>}
          <span ref={setStatusSlot} className={`min-w-0 self-center empty:hidden ${folded ? "hidden" : ""}`} />
          <span className="flex-1" />
          {history.future.length > 0 && <IconButton icon="redo" label="Redo" className={STAGE_ROUND} onClick={() => { taps.dropQuestion(); setHistory(redo); }} />}
          {(history.past.length > 0 || retakeUndo) && <IconButton icon="undo" label="Undo" className={STAGE_ROUND} onClick={undoNow} />}
        </div>,
        stageEl,
      )}
      <StatusPill photo={photo} problem={problem} quietDone={taps.confirming} over={!wide ? stageEl : undefined} slot={statusSlot} toolOpen={tool !== "looks"} />
      <RetakeMessage photoKey={key} cutting={!cutoutRevision && (photo.status === "waiting" || photo.status === "removing")} onUndo={() => void undoRetake(key, saver.current)} onAgain={(file) => void retakePhoto(key, file, saver.current, state)} />
      {listingEntry?.open && cardsHidden && cardsLeft > 0 && (
        <div className="flex items-center gap-2 px-3 lg:px-4 min-h-11 bg-panel border-t pointer-events-auto">
          <button type="button" className="flex-1 text-left text-sm font-semibold text-accent min-h-11 rounded outline-none focus-visible:ring-2 ring-accent" onClick={() => setCardsHidden(false)}>Finish the listing ({cardsLeft} left) ›</button>
        </div>
      )}
      <TapMessage taps={taps} onUseErase={() => onFixMode("erase")} onPaintEdge={() => onFixMode("edge")} />
      <EdgeMessage edge={edge} onUndo={() => setHistory(undo)} onMode={onFixMode} />
      {nudge && tool === "touchup" && (fixMode === "erase" || fixMode === "restore") && (
        <EdgeNudge onTry={() => { endNudge(); onFixMode("edge"); }} onNo={endNudge} />
      )}
      {!wide && <CoveredNote inline taps={taps} onRetake={askRetake} />}
      {/* One question at a time: not while a tool or the Save sheet is open; back on Done */}
      {tool === "looks" && !saving && <ConfirmLine taps={taps} onTapItem={() => {
        taps.tapItem();
        openFix();
        taps.startOver();
      }} />}
      {tool === "looks" && !saving && flagged && edgesAnswered !== flagged.revision && !taps.confirming && !taps.checking && taps.canTap && (
        <EdgeCheckLine offer={edgeCard} onCheck={edgeCard.rim ? fixRim : checkEdges} onRetake={retakeForEdges} onKeep={() => answerEdges("keep_as_is")} />
      )}
      {/* One card at a time: a tap's note (such as "part of your item") first; the check card waits for it, and on a phone for Done */}
      {!taps.note && (wide || tool === "looks") && <CheckCard taps={taps} onRetake={askRetake} onErase={() => {
        openFix();
        void taps.eraseChecks();
      }} />}
      {wide && !land && <ShortcutHint />}
    </>
  );

  return (
    <div className="h-dvh flex flex-col safe-top overflow-hidden">
      {/* Below 380 px every button keeps its 44 px: no gaps, and the photo menu is "⋯" */}
      <header className="flex items-center gap-0 min-[380px]:gap-1 px-1 min-[380px]:px-2 sm:px-4 h-14 land:h-12 shrink-0 bg-panel border-b">
        <a href={from ? `#/collage/${from}` : "#/"} aria-label={from ? "Back to the collage" : "All photos"} title={from ? "Back to the collage" : "All photos"} className="grid place-items-center size-11 shrink-0 rounded-full bg-raised border border-line outline-none focus-visible:ring-2 ring-accent"><Icon name="back" /></a>
        <PhotoMenu photo={photo} name={itemName(listingEntry?.listing)} switcher={switcher} onShortcuts={(from) => {
          helpFrom.current = from;
          setHelpOpen(true);
        }} onRetake={askRetake} onBringBack={() => void undoRetake(key, saver.current)}
          onHideSerials={imageId ? () => void privacy.hideSerials() : undefined} onHideScreen={imageId ? () => void privacy.blurScreen() : undefined} onDelete={() => {
          deleteNow();
        }} />
        {/* With its word on a computer, like every header control (Spotlight §4) */}
        {wide && canCompare && (desk
          ? compareButton("min-h-11 gap-1.5 px-3 rounded-full text-sm font-semibold flex!", <span>Compare</span>)
          : compareButton("size-11 rounded-control"))}
        <span className="relative shrink-0">
          {/* Labelled (Spotlight §4); just the tag on the narrowest phones */}
          <Button aria-pressed={listingInPanel || undefined} className={`px-3! max-[379px]:px-0! max-[379px]:size-11 ${listingInPanel ? "bg-accent-soft! border-accent!" : ""}`} aria-label="Listing draft" title={`Listing draft, ${ready}% ready`} onClick={() => (listingInPanel ? closeListing() : setDraftOpen(true))}>
            <Ring percent={ready} label={false} /><span className="max-[379px]:hidden">Listing</span>
          </Button>
          {/* Questions still unanswered: the quiet way back after Not now */}
          {listingEntry && cardsLeft > 0 && !cardsShown && <span aria-hidden className="absolute top-2 right-2 size-2.5 rounded-full bg-accent ring-2 ring-panel pointer-events-none" />}
        </span>
        {/* With their words on the computer (Spotlight §4, decision 10) */}
        {wide && <>
        <Button kind="quiet" aria-label="Undo" title="Undo" className="px-0! size-11 lg:size-auto lg:px-3! land:size-11 land:px-0!" disabled={history.past.length === 0 && !retakeUndo} onClick={undoNow}>
          <Icon name="undo" className="size-6 lg:size-5" /><span className="hidden lg:inline land:hidden">Undo</span>
        </Button>
        <Button kind="quiet" aria-label="Redo" title="Redo" className="px-0! size-11 lg:size-auto lg:px-3! land:size-11 land:px-0!" disabled={history.future.length === 0} onClick={() => { taps.dropQuestion(); setHistory(redo); }}>
          <Icon name="redo" className="size-6 lg:size-5" /><span className="hidden lg:inline land:hidden">Redo</span>
        </Button>
        </>}
        <Button kind="primary" className="ml-1" disabled={!pictures || !imageId || editsHeld} aria-describedby={editsFailed ? "edits-failed" : undefined} onClick={() => setSaving(true)}>Save</Button>
      </header>

      {cardsShown && !wide ? (
        <>
          {/* Privacy is never hidden behind the listing card: one line above it, a tap opens the photo */}
          {(privacy.tooMany || privacy.covered) && (
            <button type="button" data-keep data-privacy-pin onClick={() => setCardsHidden(true)}
              className={`shrink-0 w-full min-h-11 px-4 py-2 flex items-center gap-2 text-left text-sm font-semibold border-b bg-panel outline-none focus-visible:ring-2 ring-inset ring-accent ${privacy.tooMany ? "text-warn" : ""}`}>
              <span className="flex-1 min-w-0">{privacy.tooMany ?? privacy.covered}</span>
              <span className="shrink-0 underline underline-offset-2 text-ink">See photo</span>
            </button>
          )}
          <Cards photo={photo} variant="screen" onLeave={() => setCardsHidden(true)} onFinish={() => { setCardsHidden(true); setDraftOpen(true); }} />
        </>
      ) : (
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row-reverse relative">
        {cardsShown && wide && !listingInPanel && (
          <aside aria-label="Your listing" className="shrink-0 w-88 land:w-75 overflow-y-auto thin-scroll bg-panel border-l px-6 py-5 land:px-4 land:py-3 desk:my-4 desk:mr-4 desk:w-114 desk:rounded-[2rem] desk:border desk:border-line desk:shadow-float">
            {notesInPanel && <div className="-mx-4 -mt-3 mb-3">{messages}</div>}
            <Cards photo={photo} variant="panel" onLeave={() => setCardsHidden(true)} onFinish={() => { setCardsHidden(true); setDraftOpen(true); }} />
          </aside>
        )}
        {/* A computer: the listing is a state of the right panel (Spotlight §5.4); the stage stays in use */}
        {listingInPanel && (
          <aside aria-label="Listing draft" className="shrink-0 overflow-hidden bg-panel border-l my-4 mr-4 w-114 rounded-[2rem] border border-line shadow-float rise-in">
            <DraftSheet backTo={heading} photo={photo} retentionHours={retentionHours} onClose={closeListing} onDelete={deleteNow} onAsk={askAgain} />
          </aside>
        )}
        {original && !(cardsShown && wide) && !listingInPanel && (
          <aside key={tool} ref={panelRef} aria-label={heading} className={`order-3 lg:order-none shrink-0 lg:w-88 land:w-75 ${tool === "touchup" ? "h-[calc(40dvh-4.125rem-2px)] lg:h-auto" : tool === "looks" ? "max-h-[calc(40dvh-7.875rem-2px)]" : "max-h-[calc(40dvh-4.125rem-2px)]"} lg:max-h-none overflow-y-auto overscroll-contain thin-scroll bg-panel lg:border-l rise-in desk:my-4 desk:mr-4 desk:w-114 desk:rounded-[2rem] desk:border desk:border-line desk:shadow-float ${tool === "looks" ? "mx-2.5 rounded-t-sheet lg:mx-0 lg:rounded-none" : "mx-2.5 mb-2.5 shadow-sheet lg:shadow-none rounded-sheet lg:m-0 lg:rounded-none safe-bottom"}`}>
            {notesInPanel && messages}
            <div className={`max-w-xl mx-auto lg:px-6 lg:py-5 land:px-4 land:py-3 ${tool === "looks" ? "pt-3 pb-3" : "px-4 pt-2 pb-8 lg:pb-5"}`}>
              <div className={`items-center justify-between min-h-11 lg:flex ${tool === "looks" ? "hidden" : "flex"}`}>
                <h2 className="text-[19px] lg:text-[21px] font-bold">{heading}</h2>
                {tool !== "looks" && <Button kind="quiet" className="land:inline-flex -mr-4 text-accent!" onClick={() => openTool("looks")}>Done</Button>}
              </div>
              {tool === "looks" && !wide && tall && !tipShowing && (
                <button type="button" onClick={() => setDraftOpen(true)}
                  className={`flex items-center gap-2.5 w-full min-h-11 px-4 mb-2 text-left text-sm outline-none focus-visible:ring-2 ring-accent rounded-control ${next ? "" : "text-accent font-semibold"}`}>
                  <Ring percent={ready} label={false} />
                  <span className="flex-1 min-w-0 truncate">{next ? <><span className="font-semibold">Listing {ready}%</span> · {next}</> : "Listing ready"}</span>
                  <span className="shrink-0 font-semibold text-accent">Finish ›</span>
                </button>
              )}
              {tool === "looks" ? (
                <LooksPanel state={state} pictures={pictures} pending={pending} onEdit={onEdit} />
              ) : (
                <ToolPanel tool={tool} state={state} pending={pending} onRemoveBackground={() => retry(key)} onKeepBackground={() => keepBackground(key)} photo={original} brush={brush} onBrush={setBrush} cropShape={cropShape} onCropShape={setCropShape} selectedText={selectedText} onSelectText={setSelectedText} onEdit={onEdit} onEnd={onEnd} notice={notice} fix={taps.canTap ? { mode: fixMode, onMode: onFixMode, taps, edge } : undefined} />
              )}
            </div>
            {/* A fade at the bottom on a computer: the next card reads as "scroll for more", not cut off */}
            <div aria-hidden className="hidden desk:block sticky bottom-0 h-6 -mt-6 pointer-events-none bg-linear-to-t from-panel to-transparent" />
          </aside>
        )}
        <main ref={setStageEl} className="order-1 lg:order-none flex-1 min-w-0 min-h-0 flex relative">
          {folded && (
            <button ref={chip} type="button" aria-expanded={notesOpen} onClick={() => (notesOpen ? hideNotes() : setNotesOpen(true))}
              className={`absolute top-1 left-1/2 -translate-x-1/2 z-30 min-h-11 px-4 rounded-full border text-sm font-semibold shadow-md outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ring-accent ring-offset-paper ${notes.warn ? "bg-accent text-accent-ink border-accent" : "bg-panel"}`}>
              {notesOpen ? "Hide notes" : notes.folding < notes.count ? `${notes.folding} more ${notes.folding === 1 ? "note" : "notes"}` : `${notes.count} notes`}
            </button>
          )}
          {/* Next and previous photo: only with no tool but Looks open and nothing over the stage */}
          <SwitchingStage switcher={switcher} active={tool === "looks" && !sheetOpen && !comparing} nav={!sheetOpen && !comparing} keys={!sheetOpen}>{(swipe) => pictures ? (
            <Stage wash={wash} top={wide ? 0 : STAGE_ROW} margin={desk ? 40 : undefined} bottom={desk ? DESK_BARS : 0} swipe={swipe} edge={comparing ? undefined : stageEdge} onStroke={nudgeShown || !taps.canTap ? undefined : countStroke} state={comparing && before ? before.state : shown} pictures={comparing && before ? before.pictures : pictures} tool={tool} brush={brush} cropRatio={cropRatio} selectedText={selectedText} fontsReady={fontsReady} sweeping={photo.status === "removing"} onTouching={setTouching}
              ruleMarker={!comparing && ruleBreaks.length > 0 ? () => setOpenRule(ruleBreaks[0].rule.id) : undefined}
              tapping={tapping && !comparing} asking={taps.asking} cancels={taps.cancels} onTap={taps.tap} wholePhoto={taps.startingOver} marks={taps.marks} waiting={taps.waiting} rings={comparing ? [] : taps.rings}
              callout={taps.covered && !comparing ? { box: taps.covered, content: wide ? <CoveredNote taps={taps} onRetake={askRetake} /> : undefined } : undefined}
              onSelectText={(id) => {
              setSelectedText(id);
              if (id) setTool("text");
            }} onEdit={(next, group) => onEdit(backdropReady ? next : { ...next, background: state.background }, group)} />
          ) : (
            !problem && localUrl ? <img src={localUrl} alt="" className="m-auto max-w-full max-h-full object-contain p-4" /> : <p className="m-auto text-muted">{problem ? "" : "Opening your photo…"}</p>
          )}</SwitchingStage>
          {autoRicher && state.adjust.richerDarks && !comparing && (
            <div role="status" className="absolute z-10 bottom-3 lg:bottom-auto lg:top-3 left-1/2 -translate-x-1/2 flex items-center gap-1 whitespace-nowrap rounded-full bg-toast text-ink text-sm pl-3 pr-1 shadow-float">
              <span>Richer darks applied</span>
              <span aria-hidden="true">·</span>
              <button type="button" className="min-h-11 px-2 font-semibold underline underline-offset-2 rounded-full outline-none focus-visible:ring-2 ring-inset ring-accent" onClick={undoRicher}>Undo</button>
            </div>
          )}
        </main>
        {/* One message place, right above the panel */}
        <div ref={setNotesEl} className={tool === "touchup" && !wide
          // Fixing on a phone: over the bottom of the photo, so the photo never moves under the next tap
          ? "absolute inset-x-0 z-20 pointer-events-none"
          : notesInPanel ? "hidden"
          // Too many to fit with 60% left for the photo: behind the "2 notes" chip, opened over the photo
          : folded ? (notesOpen ? "absolute inset-x-0 z-30 max-h-[50dvh] overflow-y-auto shadow-lg"
            // Only the kept notes stay in line; the others are laid out out of the way, unseen
            : "order-2 relative [&>*:not([data-keep])]:absolute [&>*:not([data-keep])]:inset-x-0 [&>*:not([data-keep])]:top-0 [&>*:not([data-keep])]:invisible")
          : "order-2 lg:order-none lg:absolute lg:left-26 lg:right-88 desk:left-30 desk:right-122 lg:bottom-0 lg:z-10 lg:pointer-events-none"}
          style={tool === "touchup" && !wide ? { bottom: panelHeight } : folded && notesOpen && stageEl ? { top: stageEl.offsetTop + 52 } : undefined}>
          {!notesInPanel && messages}
        </div>
        {/* Retake: the new photo replaces this one and keeps its look. Cancelling changes nothing */}
        <input ref={retake} type="file" accept="image/*" capture={wide ? undefined : "environment"} title="Choose the new photo" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void retakePhoto(key, file, saver.current, state);
        }} />
        <nav aria-label="Tools" className={`order-4 lg:order-none shrink-0 lg:flex lg:flex-col justify-between lg:justify-start lg:gap-1 px-1 lg:p-2 lg:w-26 land:w-16 land:p-1 land:overflow-y-auto bg-panel lg:border-r safe-bottom mx-2.5 mb-2.5 rounded-b-sheet lg:m-0 lg:rounded-none desk:m-4 desk:mr-0 desk:self-start desk:rounded-[2rem] desk:border desk:border-line desk:shadow-float ${tool === "looks" ? "flex" : "hidden"}`}>
          {TOOLS.map(({ name, label, icon }) => (
            <button key={name} type="button" aria-pressed={tool === name} disabled={!original} onClick={() => openTool(name)} className={`${name === "looks" ? "hidden lg:flex" : "flex"} flex-col items-center justify-center gap-1 flex-auto lg:flex-none min-w-11 min-h-15 lg:min-h-16 land:min-h-10 land:gap-0 px-1 rounded-control text-[13px] lg:text-sm land:text-[11px] font-semibold outline-none focus-visible:ring-2 ring-inset ring-accent disabled:opacity-40 ${tool === name ? "text-accent lg:bg-accent-soft" : "text-muted"}`}>
              <Icon name={icon} />
              {label}
            </button>
          ))}
        </nav>
      </div>
      )}
      {draftOpen && !listingInPanel && <DraftSheet photo={photo} retentionHours={retentionHours} onClose={() => setDraftOpen(false)} onDelete={deleteNow} onAsk={askAgain} />}
      {helpOpen && <ShortcutsSheet returnTo={helpFrom.current} onClose={() => setHelpOpen(false)} />}
      {parts && choosing && imageId && <HiddenPartsChoice imageId={imageId} question={{ ...parts, state }} onAnswer={answerParts} onClose={() => setChoosing(false)} />}
      {versions && choosing && imageId && <VersionChoice imageId={imageId} versions={{ ...versions, here: state }} onKeep={keepVersion} onClose={() => setChoosing(false)} />}
      {saving && imageId && !editsHeld && <SaveSheet otherLacks={keptOne ? whatShows(state, keptOne.versions[keptOne.which === "here" ? "there" : "here"]) : []} photo={{ key, name: photo.name, imageId, size: original, picture: shownPicture.current }} onRetaken={onRetaken} state={state} removing={pending} checking={privacy.checking || privacy.unread} checkingWait={privacy.wait} tooMany={privacy.tooMany} onEdit={onEdit} onClose={() => setSaving(false)} />}
    </div>
  );
}

/** Says what is happening to the background, in one corner so that it never hides the photo. */
/** `quietDone`: another line already follows up on the finished cutout, so "Done" isn't said twice. */
/**
 * The photo's progress. With `over` (a phone in portrait with a tool open) plain progress takes no height: a 3 px bar
 * on the stage's top edge and a small pill in its corner, so the photo keeps its room (UX §17). Problems and
 * buttons stay in the message place.
 */
/** The phone stage row's height with its 8 px inset: 44 px buttons, then a finger's width (Chrome snaps a touch to a
 *  nearby button, so a swipe starting just under Undo would be lost) */
const STAGE_ROW = 8 + 44 + 12;
/**
 * A computer keeps one bar's height (56 px) free under the photo, so with the 40 px margin it ends clear of the
 * status or a note (UX, Spotlight §5.4). Fixed, not measured: the photo mustn't jump as bars come and go.
 */
const DESK_BARS = 56;
const STAGE_ROUND = "pointer-events-auto bg-raised border border-line shadow-float";

function StatusPill({ photo, problem, quietDone = false, over, slot, toolOpen = false }: { photo: StudioPhoto; problem?: string; quietDone?: boolean; over?: HTMLElement | null; slot?: HTMLElement | null; toolOpen?: boolean }) {
  const { photos, finished, retry, keepBackground } = usePhotos();
  const [now, setNow] = useState(Date.now());
  const { key, status } = photo;
  const recent = finished && now - finished.at < 5000;
  const ticking = status === "uploading" || status === "waiting" || status === "removing" || recent;
  useEffect(() => {
    setNow(Date.now());
    if (!ticking) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking, finished]);

  // Honest progress: the server's real step, real counts, the time since the photo was added
  const line = problem
    ? { text: problem, bar: { kind: "none" as const }, warn: true, actions: [], announce: problem }
    : progressLine(photo, now, finished?.key === key && !quietDone ? finished.at : undefined);
  const working = status === "uploading" || status === "waiting" || status === "removing";
  // The phone may be locked once the server has the photo; a lost connection says so
  // Only with no tool open, where there's room for it
  const canLock = photo.safe && working && status !== "uploading" && !toolOpen && window.matchMedia("(pointer: coarse)").matches;
  const hint = !problem && working ? [photo.note, canLock && "You can lock your phone. We'll keep going."].filter(Boolean).join(" ") : "";
  const other = recent && finished.key !== key ? photos.find((p) => p.key === finished.key) : undefined;
  const otherListing = useListings((s) => (other ? s.entries[other.key]?.listing : undefined));
  const otherName = otherListing && itemName(otherListing) !== "Untitled item" ? itemName(otherListing) : undefined;
  const base = "flex items-center gap-2 px-3 lg:px-4 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t";
  // One line at a time: this photo's own news first, then another photo that finished
  if (!line && !other) return null;
  if (over && line && !line.warn && line.actions.length === 0) {
    const fraction = line.bar.kind === "bytes" ? line.bar.fraction : line.bar.kind === "full" ? 1 : undefined;
    return (
      <>
        {/* Heard as before; seen on the photo */}
        <span role="status" className="sr-only">{line.announce}</span>
        {createPortal(
          // The bar is progress: it fades with the status once the work is done (Spotlight §17)
          <div aria-hidden className={`absolute inset-x-0 top-0 z-20 pointer-events-none ${status === "ready" ? "fade-late" : ""}`}>
            <span className="block h-[3px] bg-accent/20 overflow-hidden">
              {fraction === undefined
                ? <span className="block h-full animate-sweep motion-reduce:animate-none"><span className="block h-full w-1/3 bg-accent" /></span>
                : <span className="block h-full bg-accent transition-[width] duration-300" style={{ width: `${fraction * 100}%` }} />}
            </span>
          </div>,
          over,
        )}
        {/* In the stage's top row, beside Compare */}
        {slot && createPortal(
          <span aria-hidden className={`block rounded-2xl bg-panel/85 px-3 py-1 text-[13px] tabular-nums shadow-float ${status === "ready" ? "fade-late" : ""}`}>
            <span className="block truncate font-semibold">{line.text}</span>
            {hint && <span className="block text-xs text-muted">{hint}</span>}
          </span>,
          slot,
        )}
      </>
    );
  }
  return (
    <div>
      {!line && other && (
        <div role="status" className={`${base} min-h-11`}>
          {/* Named by the item, never the file (Spotlight §4) */}
          <span className="truncate">{otherName ? `${otherName} is ready` : "Your next photo is ready"}</span>
          <a href={`#/photo/${other.key}`} className={`${buttonClass("quiet")} text-sm! underline underline-offset-4 ml-auto`}>Open</a>
        </div>
      )}
      {line && (
        <div className={`${base} min-h-11 flex-wrap ${status === "ready" && !problem ? "fade-late" : ""} ${line.warn ? "text-warn" : ""}`}>
          {line.bar.kind === "dots" && <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent animate-pulse motion-reduce:animate-none" />}
          {/* The clock is hidden from screen readers, which would otherwise read it out every second */}
          <span aria-hidden={!line.warn} role={line.warn ? "alert" : undefined} className="flex-1 min-w-40 py-2 tabular-nums">
            <span className="block font-semibold">{line.text}</span>
            <ProgressBar bar={line.bar} className="mt-1.5" />
            {/* Its own line, so the step name never wraps around it */}
            {hint && <span className="block mt-1 text-[13px] text-muted">{hint}</span>}
          </span>
          {!line.warn && <span role="status" className="sr-only">{line.announce}</span>}
          {line.actions.length > 0 && !problem && (
            <span className="flex flex-wrap gap-x-1 shrink-0">
              {line.actions.includes("retry") && <Button kind="quiet" className="text-sm!" onClick={() => retry(key)}>Try again</Button>}
              {line.actions.includes("keep") && photo.imageId && (
                <Button kind={line.warn ? "quiet" : "plain"} className="text-sm! my-1 whitespace-nowrap" onClick={() => keepBackground(key)}>Keep the original background</Button>
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** The photo's menu, behind its name in the header: Retake, Bring back the earlier photo (24 hours), Delete. */
function PhotoMenu({ photo, name, switcher, onShortcuts, onRetake, onBringBack, onDelete, onHideSerials, onHideScreen }: { photo: StudioPhoto; name: string; switcher: PhotoSwitch; onShortcuts: (from: HTMLElement | null) => void; onRetake: () => void; onBringBack: () => void; onDelete: () => void; onHideSerials?: () => void; onHideScreen?: () => void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  // Hidden once the time is over, with no countdown
  const canBringBack = photo.undoUntil !== undefined && photo.undoUntil > Date.now();
  const item = (label: string, run: () => void, warn = false) => (
    <button type="button" role="menuitem" className={`block w-full text-left min-h-11 px-4 font-semibold outline-none focus-visible:bg-accent-soft focus-visible:ring-2 ring-inset ring-accent hover:bg-ink/5 ${warn ? "text-warn" : ""}`}
      onClick={() => { setOpen(false); run(); }}>{label}</button>
  );
  return (
    <div ref={menu} className="relative flex-1 min-w-11">
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Photo menu, ${name}`} title={name} onClick={() => setOpen(!open)}
        className="flex items-center justify-center min-[380px]:justify-start gap-1 max-w-full min-h-11 min-w-11 px-2 rounded-control text-sm text-muted outline-none focus-visible:ring-2 ring-accent">
        <span className="truncate max-[379px]:hidden font-semibold text-ink">{name}</span>
        <span aria-hidden className="shrink-0 text-xs max-[379px]:hidden">▾</span>
        <span aria-hidden className="text-xl leading-none min-[380px]:hidden">⋯</span>
      </button>
      {open && (
        <div role="menu" aria-label="This photo" className="absolute left-0 top-full z-40 mt-1 min-w-60 py-1 rounded-control border bg-panel shadow-float">
          {/* The whole name, which the header may cut short */}
          <p className="px-4 pt-2 font-semibold">{name}</p>
          {switcher.place && <p className="px-4 pt-1 pb-1 text-sm text-muted">{switcher.place}</p>}
          {switcher.next && item("Next photo", () => switcher.go(1))}
          {switcher.prev && item("Previous photo", () => switcher.go(-1))}
          {item("Retake photo", onRetake)}
          {canBringBack && item("Bring back the earlier photo", onBringBack)}
          {onHideSerials && item("Hide serials", onHideSerials)}
          {onHideScreen && item("Hide screen text", onHideScreen)}
          {!touchOnly() && item("Keyboard shortcuts", () => onShortcuts(trigger.current))}
          {item("Delete photo", onDelete, true)}
        </div>
      )}
    </div>
  );
}

/** Retake's one line, in the editor's message place. */
function RetakeMessage({ photoKey, cutting, onUndo, onAgain }: { photoKey: string; cutting: boolean; onUndo: () => void; onAgain: (file: File) => void }) {
  const line = useRetakes((s) => s.lines[photoKey]);
  const clear = () => useRetakes.getState().set(photoKey, undefined);
  // A plain "done" or "back" goes by itself; the covers line stays until dismissed or the seller leaves
  const lasting = line?.kind === "problem" || (line?.kind === "done" && (line.coversDropped > 0 || line.collageCovers > 0));
  useEffect(() => {
    // "Done" counts its 12 s from when the look shows
    if (!line || lasting || line.kind === "sending" || line.kind === "undoing" || (line.kind === "done" && cutting)) return;
    const timer = setTimeout(clear, line.kind === "done" ? 12_000 : 5000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line, lasting, cutting]);
  // Leaving the photo ends the line; the editor opening afresh on the retaken photo doesn't
  useEffect(() => () => {
    if (!window.location.hash.startsWith(`#/photo/${photoKey}`)) clear();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!line) return null;
  const { strong, text } = retakeText(line, cutting);
  const warn = line.kind === "problem" || (line.kind === "done" && line.coversDropped > 0);
  return (
    // Kept in view (data-keep): it answers what the seller just did, and its Undo lasts only a few seconds
    <div data-keep role="status" className="flex items-start gap-2 px-3 lg:px-4 py-2 text-sm pointer-events-auto w-full bg-panel lg:bg-panel/95 border-t">
      <div className={`flex-1 min-w-0 py-1.5 ${warn ? "text-warn" : ""}`}>
        {strong && <span className="font-semibold">{strong} </span>}
        {text}
        {line.kind === "sending" && <ProgressBar bar={{ kind: "bytes", fraction: line.size ? line.sent / line.size : 0 }} className="mt-1.5" />}
      </div>
      {line.kind === "done" && line.collageCovers > 0 && (
        <a href={line.collages.length === 1 ? `#/collage/${line.collages[0]}` : "#/"} className={`${buttonClass("quiet")} text-sm!`}>{line.collages.length === 1 ? "Open collage" : "Open collages"}</a>
      )}
      {line.kind === "done" && <Button kind="quiet" className="text-sm!" onClick={onUndo}>Undo</Button>}
      {line.kind === "problem" && line.again && <Button kind="quiet" className="text-sm!" onClick={() => onAgain(line.again!)}>Try again</Button>}
      {lasting && <IconButton icon="close" label="Hide this message" onClick={clear} />}
    </div>
  );
}

/** The cutout revision whose "Check the edges" the seller answered, on this device. */
function answeredEdges(key: string): number | undefined {
  try {
    return Number(localStorage.getItem(`studio.edges.${key}`)) || undefined;
  } catch {
    return undefined;
  }
}
function rememberEdges(key: string, revision: number) {
  try {
    localStorage.setItem(`studio.edges.${key}`, String(revision));
  } catch {
    // Storage off: it may ask again next visit
  }
}
