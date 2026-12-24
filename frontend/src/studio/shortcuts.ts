import { flagOn } from "../lib/flags";
/** What a key does in the editor (UX quick wins A2). Logic only: the editor decides what each one means. */
export type Shortcut =
  | { kind: "undo" }
  | { kind: "redo" }
  | { kind: "save" }
  | { kind: "compare" }
  | { kind: "look"; index: number }
  | { kind: "listing" }
  | { kind: "delete" }
  | { kind: "brush"; step: -1 | 1 }
  /** Edge mode in Fix. */
  | { kind: "edge" }
  /** The Straight edge in Erase and Bring back, on or off. */
  | { kind: "straight" }
  /** Closes the open tool, as Done does. */
  | { kind: "close" }
  | { kind: "help" };

export interface ShortcutRow {
  keys: string[][];
  what: string;
}

/** The "?" sheet, in its groups. Each row's `keys` are alternatives, each a set of keys pressed together. */
export function shortcutGroups(mac: boolean): { name: string; rows: ShortcutRow[] }[] {
  const cmd = mac ? "⌘" : "Ctrl";
  return [
    { name: "Photos", rows: [
      { keys: [["←"], ["→"]], what: "Previous or next photo" },
      { keys: [["PageUp"], ["PageDown"]], what: "Previous or next photo" },
      { keys: [["Delete"], ["Backspace"]], what: "Delete this photo (you can undo)" },
    ] },
    { name: "Editing", rows: [
      { keys: [[cmd, "Z"]], what: "Undo" },
      { keys: [["⇧", cmd, "Z"], ...(mac ? [] : [["Ctrl", "Y"]])], what: "Redo" },
      { keys: [["B"]], what: "Hold to see the original photo" },
      { keys: [["1"], ["2"], ["3"], ["4"]], what: "Pick the 1st to 4th look" },
      { keys: [["["], ["]"]], what: "Smaller or bigger brush or band, in Fix" },
      { keys: [["E"]], what: "Edge: paint along an unclear edge, in Fix" },
      { keys: [["⇧", "drag"]], what: "A straight band, in Edge" },
      ...(flagOn("straightEdge") ? [
        { keys: [["R"]], what: "Straight edge on or off, in Erase and Bring back" },
        { keys: [["⇧", "click"]], what: "Place the Straight edge's two ends, one click each" },
      ] : []),
      { keys: [[cmd, "S"]], what: "Save" },
      { keys: [["Esc"]], what: "Close the tool or sheet that's open" },
      { keys: [["?"]], what: "Show these shortcuts" },
    ] },
    { name: "Listing", rows: [
      { keys: [["L"]], what: "Open the listing" },
      { keys: [["⇧", cmd, "C"]], what: "Copy the whole listing, when it's open" },
    ] },
    { name: "In a collage", rows: [
      { keys: [["Tab"], ["⇧", "Tab"]], what: "Choose the next or previous photo" },
      { keys: [["←"], ["→"], ["↑"], ["↓"]], what: "Move the chosen photo; with ⇧, further" },
      { keys: [["["], ["]"]], what: "Turn the chosen item in a Group; with ⇧, 15°" },
      { keys: [["Delete"], ["Backspace"]], what: "Take the chosen photo out" },
      { keys: [[cmd, "Z"], ["⇧", cmd, "Z"]], what: "Undo, redo" },
      { keys: [["Esc"]], what: "Stop choosing" },
    ] },
  ];
}

/** On a Mac the shortcuts use ⌘ in place of Ctrl. */
export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Typing in a field, or a menu, dialog or slider that handles its own keys. */
export function busyTarget(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (typeof element?.closest !== "function") return false;
  if (element.closest("[contenteditable=''], [contenteditable=true], [role=menu], [role=dialog], [role=alertdialog], [role=listbox], [role=slider]")) return true;
  const field = element.closest("input, textarea, select") as HTMLInputElement | null;
  if (!field) return false;
  // Buttons, checkboxes and the like don't take letters
  return field.tagName !== "INPUT" || !NOT_TYPING.includes(field.type);
}

const NOT_TYPING = ["button", "checkbox", "radio", "range", "submit", "reset", "color", "file"];

/**
 * Something that moves with the arrow keys (and Home, End, PageUp, PageDown) itself: a field, a native slider
 * or radio, a select, contenteditable, or an ARIA slider, radio, tab, listbox or menu, or inside one. Those keys
 * are its, not the next photo's. Letters still follow busyTarget.
 */
export function takesArrows(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (typeof element?.closest !== "function") return false;
  if (busyTarget(target)) return true;
  if (element.closest("select, [role=slider], [role=radio], [role=radiogroup], [role=tab], [role=tablist], [role=listbox], [role=menu], [role=menubar]")) return true;
  const field = element.closest("input") as HTMLInputElement | null;
  return field?.type === "range" || field?.type === "radio";
}

export interface KeyPress {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  target: EventTarget | null;
}

/** Steps along the Fix panel's brush slider (8 to 108). */
export const BRUSH_SIZES = [8, 12, 20, 28, 36, 48, 64, 84, 108];

/** One size step smaller or bigger, from any size. */
export function nextBrushSize(size: number, step: -1 | 1): number {
  if (step === 1) return BRUSH_SIZES.find((s) => s > size) ?? BRUSH_SIZES.at(-1)!;
  return [...BRUSH_SIZES].reverse().find((s) => s < size) ?? BRUSH_SIZES[0];
}

/**
 * The shortcut this key press means, or nothing. Never while typing in a field or inside a dialog or menu.
 * Next and previous photo are PhotoSwitch's; a sheet or menu closes itself with Escape.
 */
export function shortcutFor(e: KeyPress): Shortcut | undefined {
  if (e.key === "Escape") {
    // Also while typing: the Text tool opens in its text box. A sheet that just closed took the key (defaultPrevented)
    const own = e.defaultPrevented || e.isComposing || e.repeat || (e.target as Element | null)?.closest?.("[role=menu], [role=dialog], [role=alertdialog]");
    return own ? undefined : { kind: "close" };
  }
  if (e.altKey || busyTarget(e.target)) return undefined;
  const command = e.ctrlKey || e.metaKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (command) {
    if (key === "z") return { kind: e.shiftKey ? "redo" : "undo" };
    if (key === "y" && !e.shiftKey) return { kind: "redo" };
    if (key === "s" && !e.shiftKey) return { kind: "save" };
    return undefined;
  }
  if (e.key === "?") return e.repeat ? undefined : { kind: "help" };
  if (e.code === "BracketLeft" || key === "[") return { kind: "brush", step: -1 };
  if (e.code === "BracketRight" || key === "]") return { kind: "brush", step: 1 };
  if (e.repeat || e.shiftKey) return undefined;
  if (key === "b") return { kind: "compare" };
  if (key === "l") return { kind: "listing" };
  if (key === "e") return { kind: "edge" };
  if (key === "r") return { kind: "straight" };
  // Not from a focused slider, radio, select or tab: just dragged Brightness, Backspace doesn't take the photo
  if (key === "Delete" || key === "Backspace") return takesArrows(e.target) ? undefined : { kind: "delete" };
  if (/^[1-4]$/.test(key)) return { kind: "look", index: Number(key) - 1 };
  return undefined;
}
