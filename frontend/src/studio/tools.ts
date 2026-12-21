import type { IconName } from "./ui";

export type ToolName = "looks" | "background" | "touchup" | "crop" | "light" | "text" | "size";

export const TOOLS: { name: ToolName; label: string; icon: IconName }[] = [
  { name: "looks", label: "Looks", icon: "looks" },
  { name: "background", label: "Background", icon: "background" },
  { name: "touchup", label: "Erase", icon: "erase" },
  { name: "size", label: "Size", icon: "size" },
  { name: "light", label: "Light", icon: "light" },
  { name: "crop", label: "Crop", icon: "crop" },
  { name: "text", label: "Text", icon: "text" },
];
