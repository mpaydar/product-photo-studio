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
