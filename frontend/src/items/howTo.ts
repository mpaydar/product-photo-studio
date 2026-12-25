/**
 * "How do I open this screen?" for "Shows it works" shots (UX guided angles §6.3, build B6). Steps only where a
 * maker's own support page says them (Market research, read in full 2026-12-22); otherwise one line saying
 * what to show. Never a command on a Mac; on Windows one, typed by the seller, never copied or pasted.
 */
export interface HowTo {
  device: string;
  /** Exact menu words, 2–4 lines. Absent: no maker page, so only `show` is said. */
  steps?: string[];
  source?: { label: string; url: string };
  show?: string;
  /** Windows' battery report: behind "Show the steps", with the command to type. */
  command?: { line: string; note: string; steps: string[] };
}

const APPLE = "From Apple Support";
export const HOW_TO: Record<string, HowTo[]> = {
  "laptop.system-info": [
    { device: "Mac", steps: ["Apple menu \u203a About This Mac"], source: { label: APPLE, url: "https://support.apple.com/en-us/102767" } },
    { device: "Windows", steps: ["Right-click Start \u203a Settings \u203a System \u203a About"], source: { label: "From Microsoft Support", url: "https://support.microsoft.com/help/13443" } },
  ],
  "laptop.battery-health": [
    {
      device: "Mac",
      steps: ["Apple menu \u203a System Settings \u203a Battery", "Click the \u24d8 button next to Battery Health"],
      source: { label: APPLE, url: "https://support.apple.com/guide/mac-help/change-battery-settings-mchlfc3b7879/mac" },
    },
    {
      device: "Windows",
      show: "Battery wear on Windows needs one typed command",
      command: {
        steps: ["Click Start, type cmd and open Command Prompt", "Type the line below and press Enter", "Open the file it names", "Photograph the Design capacity and Full charge capacity table"],
        line: "powercfg /batteryreport",
        note: "This makes a battery report file on your PC. It doesn't change settings or send anything.",
      },
      source: { label: "From Dell Support", url: "https://www.dell.com/support/kbdoc/en-ca/000130117" },
    },
  ],
  "phone.battery-health": [
    { device: "iPhone", steps: ["Settings \u203a Battery \u203a Battery Health", "Show Maximum Capacity"], source: { label: APPLE, url: "https://support.apple.com/en-us/101575" } },
    { device: "Pixel", steps: ["Settings \u203a Battery \u203a Battery health (Pixel 8a and later)"], source: { label: "From Google Pixel Help", url: "https://support.google.com/pixelphone/answer/15738128" } },
    { device: "Samsung", show: "Open the screen that shows battery health, if your phone has one." },
    { device: "Other Android", show: "Open the screen that shows battery health, if your phone has one." },
  ],
  "phone.settings-about": [
    { device: "iPhone", steps: ["Settings \u203a General \u203a About"], source: { label: APPLE, url: "https://support.apple.com/en-us/108037" } },
    // No maker page read for these: the shot's own hint says what to show
    { device: "Pixel" },
    { device: "Samsung" },
    { device: "Other Android" },
  ],
  "console.tv-system-info": [
    { device: "PS5", steps: ["Home screen \u203a Settings \u203a Storage"], source: { label: "From PlayStation Support", url: "https://www.playstation.com/en-us/support/hardware/ps5-manage-storage-space/" } },
    { device: "Xbox", show: "Open the screen that shows the storage." },
    { device: "Switch", show: "Open the screen that shows the storage." },
  ],
};

/** The cards for a shot; one plain line from its hint where there is no table. */
export const howToFor = (shotId: string, hint: string): HowTo[] => HOW_TO[shotId] ?? [{ device: "", show: hint }];

export const PHOTO_LINE = "A photo with the edges of the device in view shows buyers it's this one.";
export const COVER_LINE = "We try to cover serial numbers and names for you. Check every photo before you post.";

const deviceKey = (itemId: string, shotId: string) => `studio.item.device.${itemId}.${shotId.split(".")[0]}`;
export function rememberedDevice(itemId: string, shotId: string): string | undefined {
  try {
    return localStorage.getItem(deviceKey(itemId, shotId)) ?? undefined;
  } catch {
    return undefined;
  }
}
export function rememberDevice(itemId: string, shotId: string, device: string) {
  try {
    localStorage.setItem(deviceKey(itemId, shotId), device);
  } catch {
    // Asked again next time
  }
}
