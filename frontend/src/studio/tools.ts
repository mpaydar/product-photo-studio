import type { IconName } from "./ui";

export type ToolName = "background" | "touchup" | "crop" | "light" | "text" | "size";

export const TOOLS: { name: ToolName; label: string; icon: IconName }[] = [
  { name: "background", label: "Background", icon: "background" },
  { name: "touchup", label: "Erase", icon: "erase" },
  { name: "crop", label: "Crop", icon: "crop" },
  { name: "light", label: "Light", icon: "light" },
  { name: "text", label: "Text", icon: "text" },
  { name: "size", label: "Size", icon: "size" },
];
