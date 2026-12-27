import { QUIET, type CheckAnswer } from "../checks";

export interface AppTip {
  text: string;
  /** ready: the checks say Ready. fix: it holds Ready back. hint: it would look better, but the photo is fine. */
  tone: "ready" | "fix" | "hint";
  /** A second line, small. */
  more?: string;
}

/**
 * The iPhone app's one big tip: what to do now, else "Ready" once the checks say so, else nothing. A hint doesn't hold
 * Ready back, so then it says both: the green shutter and the hint's dot belong together.
 */
export function appTip({ tip, loud, ready }: { tip?: string; loud: boolean; ready: boolean }): AppTip | undefined {
  if (tip && loud) return { text: tip, tone: "fix" };
  if (tip) return { text: ready ? `Ready. ${tip}` : tip, tone: "hint" };
  return ready ? { text: "Ready", tone: "ready" } : undefined;
}

/** What the line says about a photo, for a moment. `late`: how its cutout came out, not the shutter just pressed. */
export type SaidOfPhoto = AppTip & { late?: boolean };

/**
 * The big line: the photo just taken comes first, for a moment. Then what holds the next photo back; how a cutout came
 * out can be 20 s late, so it never hides that. Work going on is said while there's nothing to fix.
 */
export function bigLine({ said, working, tip, loud, ready }: { said?: SaidOfPhoto; working?: AppTip; tip?: string; loud: boolean; ready: boolean }): AppTip | undefined {
  const live = appTip({ tip, loud, ready });
  if (said && !(said.late && loud)) return said;
  return (loud ? undefined : working) ?? live;
}

/** right: a check said so. fix, hint: as the tip's. none: no reading (no motion, no frame yet), never shown as right. */
export type Mark = "right" | "fix" | "hint" | "none";
export interface Label {
  name: "Level" | "Angle" | "Distance" | "Light" | "Sharp";
  mark: Mark;
}

const LABELS: { name: Label["name"]; ids: CheckAnswer["id"][]; needs: CheckAnswer["id"][] }[] = [
  { name: "Level", ids: ["angle", "level"], needs: ["angle", "level"] },
  // "near" needs LiDAR, so it only adds to Distance: without it the tick is about the frame alone
  { name: "Distance", ids: ["near", "small", "cut-off", "box"], needs: ["small", "cut-off"] },
  { name: "Light", ids: ["dark", "bright", "glare"], needs: ["dark", "bright", "glare"] },
  // The gyroscope only adds to it: the picture alone can say sharp
  { name: "Sharp", ids: ["blur", "shake"], needs: ["blur"] },
];

/**
 * The four labels under the picture, from the checks' own answers. A tick needs every reading it stands for. The
 * background's check ("low-contrast") has no label: it's only ever a tip.
 * `glass`: the first one is called Angle there; it stands for the angle and the level all the same.
 */
export function labelsOf(answers: CheckAnswer[], glass = false): Label[] {
  return LABELS.map(({ name: usual, ids, needs }) => {
    const name = glass && usual === "Level" ? "Angle" : usual;
    const bad = answers.filter((a) => ids.includes(a.id) && !a.ok);
    if (bad.length > 0) return { name, mark: bad.every((a) => QUIET.has(a.id)) ? "hint" : "fix" };
    return { name, mark: needs.every((id) => answers.some((a) => a.id === id)) ? "right" : "none" };
  });
}
