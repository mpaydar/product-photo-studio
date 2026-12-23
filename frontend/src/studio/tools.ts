import type { IconName } from "./ui";

export type ToolName = "looks" | "background" | "touchup" | "crop" | "light" | "text" | "size";

/** `title` heads the panel when it says more than the short label in the tool row. */
export const TOOLS: { name: ToolName; label: string; title?: string; icon: IconName }[] = [
  { name: "looks", label: "Looks", icon: "looks" },
  { name: "background", label: "Background", icon: "background" },
  { name: "touchup", label: "Fix", title: "Fix cutout", icon: "erase" },
  { name: "size", label: "Size", icon: "size" },
  { name: "light", label: "Light", icon: "light" },
  { name: "crop", label: "Crop", icon: "crop" },
  { name: "text", label: "Text", icon: "text" },
];

// The tool that stays open when switching to the next or previous photo, with its settings
// (the brush and the Fix mode). A tap question left unanswered is never carried: it is cancelled
let carried: ToolName = "looks";
const settings = new Map<string, unknown>();
let switching = false;

/** The editor notes its open tool as it changes. */
export const noteTool = (tool: ToolName) => {
  carried = tool;
};
/** And the settings that go with it. */
export const noteSetting = (name: string, value: unknown) => {
  settings.set(name, value);
};
/** Next/previous photo: the next editor opens in the same tool. */
export const carryTool = () => {
  switching = true;
};
/**
 * The tool a new editor opens in: the carried one after a switch, else Looks. Fix needs a cutout, so a photo
 * that won't have one (kept background, stopped, failed) opens in Looks.
 */
export function startTool(cutout: boolean): ToolName {
  const tool = switching ? carried : "looks";
  switching = false;
  return tool === "touchup" && !cutout ? "looks" : tool;
}
/** A carried setting, else the starting one. */
export const carriedSetting = <T>(name: string, start: T): T => (settings.has(name) ? (settings.get(name) as T) : start);
