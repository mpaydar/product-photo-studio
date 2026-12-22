import { edit, type EditState } from "./editState";

export interface Look {
  id: string;
  label: string;
  /** Only a look made for a marketplace sets size and position, so the others never undo a chosen size. */
  changes: Pick<EditState, "background" | "shadow"> & Partial<Pick<EditState, "output" | "subject">>;
}

const shadow = (opacity: number) => ({ opacity, blur: 0.04, offsetX: 0, offsetY: 0.02 });

export const LOOKS: Look[] = [
  { id: "white", label: "White", changes: { background: { kind: "color", color: "#ffffff" }, shadow: null } },
  {
    id: "ebay",
    label: "eBay ready",
    changes: {
      background: { kind: "color", color: "#ffffff" },
      shadow: null,
      output: { width: 1600, height: 1600 },
      subject: { mode: "fit", padding: 0.05 },
    },
  },
  { id: "soft", label: "Soft shadow", changes: { background: { kind: "color", color: "#f4f5f7" }, shadow: shadow(0.3) } },
  { id: "grey", label: "Light gray", changes: { background: { kind: "color", color: "#e3e6ea" }, shadow: null } },
  // Not darker, or the edges of a black laptop would disappear
  { id: "graphite", label: "Graphite", changes: { background: { kind: "gradient", from: "#a9b1bd", to: "#6b7380", angle: 0 }, shadow: shadow(0.35) } },
  { id: "blue", label: "Cool blue", changes: { background: { kind: "gradient", from: "#8fb4dc", to: "#dcebfa", angle: 0 }, shadow: shadow(0.25) } },
];

export const applyLook = (state: EditState, look: Look): EditState => edit(state, look.changes);

/** The look the photo has now. The most specific one wins, as eBay ready is also White. */
export function currentLook(state: EditState): Look | undefined {
  const matches = LOOKS.filter((look) => applyLook(state, look) === state);
  return matches.find((look) => look.changes.output) ?? matches[0];
}
