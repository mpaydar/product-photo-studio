import { CHECK_IDS, TIPS, type CheckAnswer, type CheckId } from "./checks";
import type { Tilt } from "./level";

/**
 * For headless tester passes only: ?camtest=<state> forces one shot-check state (ok, or one of CHECK_IDS), and
 * &camtilt=<pitch>,<roll> a fixed tilt. Read only here; with neither in the address, nothing changes.
 */
export interface CamTest {
  state?: "ok" | CheckId;
  tilt?: Tilt;
}

export function readCamTest(href = globalThis.location?.href ?? ""): CamTest {
  let params: URLSearchParams;
  try {
    const url = new URL(href);
    params = new URLSearchParams(url.search);
    const inHash = url.hash.indexOf("?");
    if (inHash >= 0) new URLSearchParams(url.hash.slice(inHash + 1)).forEach((v, k) => params.set(k, v));
  } catch {
    return {};
  }
  const out: CamTest = {};
  const state = params.get("camtest");
  if (state === "ok" || (CHECK_IDS as readonly string[]).includes(state ?? "")) out.state = state as CamTest["state"];
  const tilt = params.get("camtilt")?.split(",").map(Number);
  if (tilt?.length === 2 && tilt.every(Number.isFinite)) out.tilt = { pitch: tilt[0], roll: tilt[1] };
  return out;
}

/** The forced answers for a state: every check ok but the one named. */
export const forcedAnswers = (state: NonNullable<CamTest["state"]>): CheckAnswer[] =>
  CHECK_IDS.map((id) => (id === state ? { id, ok: false, tip: TIPS[id] } : { id, ok: true }));
