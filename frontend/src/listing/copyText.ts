/**
 * Copies text. On plain http, where browsers give no clipboard, the older way still works. False when neither did:
 * the box, if there is one, is then left with its text selected for the seller to copy by hand.
 */
export async function copyText(text: string, box?: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Not there, or not allowed
  }
  const from = box ?? document.createElement("textarea");
  const focused = document.activeElement as HTMLElement | null;
  if (!box) {
    from.value = text;
    from.readOnly = true;
    from.style.position = "fixed";
    from.style.opacity = "0";
    // Beside the button, so a dialog that keeps the focus inside itself lets it be selected
    (focused?.parentElement ?? document.body).append(from);
  }
  from.focus();
  from.setSelectionRange(0, from.value.length);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    // Switched off: by hand
  }
  if (!box) from.remove();
  if (copied || !box) focused?.focus?.();
  return copied;
}

/** What to do with the selected text. */
export const copyHint = (touch: boolean, platform: string): string =>
  touch ? "Long-press the text to copy it." : `Press ${/mac/i.test(platform) ? "⌘C" : "Ctrl+C"} to copy it.`;
