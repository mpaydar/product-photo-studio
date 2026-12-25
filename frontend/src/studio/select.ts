import { postJson, request } from "../lib/http";

/**
 * Tap to choose and the check around the item, on the server. See docs/tap-to-choose-design.md on
 * backend/tap. Points are fractions of the photo before turning, as for brush strokes.
 */
export type TapPoint = [number, number];
export type TapAction = "keep" | "remove" | "only";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Area {
  /** Data URL of a mask over the whole unturned photo, at most 1024 px a side. */
  mask: string;
  /** Of the item now visible. */
  share: number;
  box: Box;
  /** Remove areas: how much of it lies inside the confirmed item, or null when none is confirmed. Newer servers. */
  inside_item?: number | null;
}

export interface Selection {
  selection_id: string;
  /** Small to large. */
  areas: Area[];
  suggested: number | null;
  note: "tap_closer" | "covered" | null;
}

export type Preparation = "waiting" | "working" | "ready" | "failed";

export interface Check {
  /** "also": a named thing anywhere else in the photo, which buyers may think is included. Ranked last. */
  kind: "in_front" | "touching" | "near" | "also";
  /** null when the detector isn't sure what it is. "hand" means the seller's hand. */
  name: string | null;
  box: Box;
  /** A remove tap there selects it. */
  point: TapPoint;
  mask: string;
}

export interface SelectStatus {
  status: Preparation;
  /** null before any check, [] when there is nothing to say. */
  checks: Check[] | null;
}

const base = (imageId: string) => `/api/images/${imageId}/select`;

/** Starts the slow work once per photo. `ahead` when the editor opens, before anyone taps. */
export async function prepare(imageId: string, ahead = false): Promise<SelectStatus> {
  return (await postJson(`${base(imageId)}/prepare${ahead ? "?ahead=true" : ""}`, {})).json();
}

export async function selectStatus(imageId: string): Promise<SelectStatus> {
  return (await request(base(imageId))).json();
}

export async function select(
  imageId: string, body: { revision: number; points: TapPoint[]; action: TapAction; keep_points?: TapPoint[]; item_confirmed?: boolean },
): Promise<Selection> {
  return (await postJson(base(imageId), body)).json();
}

/**
 * Gives the new cutout revision, and for a keep tap whether it `added` anything: null for the other actions, not there
 * from an older server. `instead_of` drops the revision another size of the same selection made.
 */
export async function applyArea(
  imageId: string, body: { selection_id: string; area: number; brush: unknown[]; instead_of?: number | null },
): Promise<{ revision: number; added?: boolean | null }> {
  return (await postJson(`${base(imageId)}/apply`, body)).json();
}

/** `points` are the seller's keep taps on the item; none when they confirmed the cutout as their item. */
export async function checkAround(imageId: string, revision: number, points?: TapPoint[]): Promise<Check[]> {
  const body = points?.length ? { revision, points } : { revision };
  return ((await (await postJson(`${base(imageId)}/check`, body)).json()) as { checks: Check[] }).checks ?? [];
}
