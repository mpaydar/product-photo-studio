/** What a key on a computer keyboard does in the editor. Logic only: the editor decides what each one means. */
export type Shortcut =
  | { kind: "erase" }
  | { kind: "restore" }
  | { kind: "tap" }
  | { kind: "brush"; step: -1 | 1 }
  | { kind: "undo" }
  | { kind: "redo" }
  | { kind: "save" }
  | { kind: "photo"; step: -1 | 1 }
  | { kind: "help" };

/** The cheat sheet's rows, in this order. `keys` are shown as they are written on most keyboards. */
export const SHORTCUT_LIST: { keys: string[]; what: string }[] = [
  { keys: ["←", "→"], what: "Previous or next photo" },
  { keys: ["E"], what: "Erase" },
  { keys: ["B"], what: "Bring back" },
  { keys: ["T"], what: "Tap to choose" },
  { keys: ["[", "]"], what: "Smaller or bigger brush" },
  { keys: ["Ctrl", "Z"], what: "Undo" },
  { keys: ["Ctrl", "Shift", "Z"], what: "Redo" },
  { keys: ["Ctrl", "S"], what: "Save" },
  { keys: ["?"], what: "Show these shortcuts" },
];

/** On a Mac the shortcuts use ⌘ in place of Ctrl. */
export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Typing in a field, or a menu, dialog or slider that handles its own keys. */
export function busyTarget(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (typeof element?.closest !== "function") return false;
  if (element.closest("[contenteditable=''], [contenteditable=true], [role=menu], [role=dialog], [role=listbox], [role=slider]")) return true;
  const field = element.closest("input, textarea, select") as HTMLInputElement | null;
  if (!field) return false;
  // Buttons, checkboxes and the like don't take letters
  return field.tagName !== "INPUT" || !NOT_TYPING.includes(field.type);
}

const NOT_TYPING = ["button", "checkbox", "radio", "range", "submit", "reset", "color", "file"];

export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  target: EventTarget | null;
}

/** Steps along the Fix panel's brush slider (8 to 108). */
export const BRUSH_SIZES = [8, 12, 20, 28, 36, 48, 64, 84, 108];

/** One size step smaller or bigger, from any size. */
export function nextBrushSize(size: number, step: -1 | 1): number {
  if (step === 1) return BRUSH_SIZES.find((s) => s > size) ?? BRUSH_SIZES.at(-1)!;
  return [...BRUSH_SIZES].reverse().find((s) => s < size) ?? BRUSH_SIZES[0];
}

/** The shortcut this key press means, or nothing. Never while typing in a field. */
export function shortcutFor(e: KeyPress): Shortcut | undefined {
  if (e.altKey || busyTarget(e.target)) return undefined;
  const command = e.ctrlKey || e.metaKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (command) {
    if (key === "z") return { kind: e.shiftKey ? "redo" : "undo" };
    if (key === "y" && !e.shiftKey) return { kind: "redo" };
    if (key === "s" && !e.shiftKey) return { kind: "save" };
    return undefined;
  }
  if (e.key === "?") return { kind: "help" };
  if (e.repeat && key !== "[" && key !== "]") return undefined;
  if (e.shiftKey) return undefined;
  switch (key) {
    case "e": return { kind: "erase" };
    case "b": return { kind: "restore" };
    case "t": return { kind: "tap" };
    case "[": return { kind: "brush", step: -1 };
    case "]": return { kind: "brush", step: 1 };
    case "ArrowLeft": return { kind: "photo", step: -1 };
    case "ArrowRight": return { kind: "photo", step: 1 };
  }
  return undefined;
}
