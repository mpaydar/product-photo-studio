import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "../studio/ui";

/** "What is it?": the 8 lists, by the names sellers use, and Something else (the general list). */
export const CATEGORY_CHOICES: { value: string | null; label: string }[] = [
  { value: "laptop", label: "Laptop" },
  { value: "phone", label: "Phone" },
  { value: "tablet", label: "Tablet" },
  { value: "console", label: "Game console" },
  { value: "headphones", label: "Headphones" },
  { value: "camera", label: "Camera" },
  { value: "watch", label: "Smartwatch" },
  { value: "monitor", label: "Computer or monitor" },
  { value: "other", label: "Something else" },
];

export const categoryLabel = (category: string | null) =>
  CATEGORY_CHOICES.find((c) => c.value === category && c.value !== "other")?.label ?? "Something else";

/** Accuracy's measured bars (B3): only these guesses are used; any other opens "What is it?". */
const SURE: Record<string, number> = { laptop: 0.7, monitor: 0.8, desktop_monitor: 0.8 };
export function sureCategory(guess: { category?: string | null; score?: number } | null | undefined): string | null {
  const bar = guess?.category ? SURE[guess.category] : undefined;
  if (bar === undefined || (guess?.score ?? 0) < bar) return null;
  return guess!.category === "desktop_monitor" ? "monitor" : guess!.category!;
}

// The device's last-used category comes first; nothing is chosen for the seller
const LAST = "studio.item.lastCategory";
const lastUsed = () => {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
};
export function orderedChoices(last: string | null) {
  const first = CATEGORY_CHOICES.find((c) => c.value === last && c.value !== "other");
  return first ? [first, ...CATEGORY_CHOICES.filter((c) => c !== first)] : CATEGORY_CHOICES;
}

export function CategoryPicker({ onPick, onClose }: { onPick: (category: string) => void; onClose: () => void }) {
  const choices = orderedChoices(lastUsed());
  // A tap starts that list at once, with no Continue
  const pick = (category: string) => {
    try {
      localStorage.setItem(LAST, category);
    } catch {
      // Not kept
    }
    onPick(category);
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        {/* Focus on the sheet itself, so no choice looks chosen */}
        <Dialog.Content aria-describedby={undefined} tabIndex={-1}
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}
          className="fixed z-50 inset-x-3 bottom-3 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-1/2 sm:w-md rounded-sheet bg-panel p-5 space-y-3 outline-none">
          <Dialog.Title className="text-[19px] font-bold">What is it?</Dialog.Title>
          <div className="grid grid-cols-2 gap-2">
            {choices.map((c) => (
              <Button key={c.label} className={`min-h-14 ${c.value === "other" ? "col-span-2" : ""}`} onClick={() => pick(c.value!)}>{c.label}</Button>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
