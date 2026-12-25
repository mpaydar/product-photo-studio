import { CHECK_IDS, TIPS, type CheckAnswer, type CheckId } from "./checks";
import type { Tilt } from "./level";

/**
 * For headless tester passes only: ?camtest=<state> forces one shot-check state (ok, or one of CHECK_IDS), and
 * &camtilt=<pitch>,<roll> a fixed tilt, &camshake=1|0 the gyroscope's shake. Read only here; with none in the address, nothing changes.
 */
export interface CamTest {
  state?: "ok" | CheckId;
  tilt?: Tilt;
  /** &camshake=1 (or 0): the gyroscope says shaking (or steady). */
  shake?: boolean;
  /** &camcaps=1: show what this camera lets the page control (a real-phone check; nothing about the person). */
  caps?: boolean;
  /** &camshutter=tip|hold|off: the shutter setting for a test (shutter.ts), instead of SHUTTER_MODE. */
  shutter?: "tip" | "hold" | "off";
  /** &camblind=<round 1-9>: no tips, Ready or green box, but each photo's name says what they'd have been. */
  blind?: number;
  /** &camblindlog=1: the blind rounds' log in the camera, to copy (on the phone only). */
  blindLog?: boolean;
  /** &camlog=1: everything shown as usual (the hold too), but each photo kept in the same log, as round "log". */
  log?: boolean;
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
  const shake = params.get("camshake");
  if (shake === "1" || shake === "0") out.shake = shake === "1";
  if (params.get("camcaps") === "1") out.caps = true;
  const shutter = params.get("camshutter");
  if (shutter === "tip" || shutter === "hold" || shutter === "off") out.shutter = shutter;
  const blind = params.get("camblind");
  if (blind && /^[1-9]$/.test(blind)) out.blind = Number(blind);
  if (params.get("camblindlog") === "1") out.blindLog = true;
  if (params.get("camlog") === "1") out.log = true;
  return out;
}

/** The forced answers for a state: every check ok but the one named. */
export const forcedAnswers = (state: NonNullable<CamTest["state"]>): CheckAnswer[] =>
  CHECK_IDS.map((id) => (id === state ? { id, ok: false, tip: TIPS[id] } : { id, ok: true }));
