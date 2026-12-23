import { create } from "zustand";

/** Work on its way to the server. Everything here is already kept in this browser. */
export type SaveState = "saving" | "unsaved";

export const useSaves = create<{ saves: Record<string, SaveState> }>(() => ({ saves: {} }));

/** undefined: on the server, or its own message says what is wrong. */
export function setSave(key: string, state: SaveState | undefined) {
  const { [key]: before, ...rest } = useSaves.getState().saves;
  if (before === state) return;
  useSaves.setState({ saves: state ? { ...rest, [key]: state } : rest });
}

export const worstSave = (saves: Record<string, SaveState>): SaveState | undefined => {
  const all = Object.values(saves);
  return all.includes("unsaved") ? "unsaved" : all[0];
};
