import { edit, type EditState } from "../editor/editState";
import type { Layer } from "./pictureState";

/** Names that say it: "Screenshot 2026-12-22 at 10.15.png", "Screen Shot …". */
const SAYS_SCREENSHOT = /screen[\s_-]?(shot|grab)/i;

/** Phones: a screen this many pixels wide, and about twice as tall. */
const PHONE_WIDTHS = [640, 720, 750, 828, 1008, 1080, 1125, 1170, 1179, 1206, 1242, 1260, 1280, 1284, 1290, 1320, 1344, 1440];
/** Tablets and computers, longer side first. 4:3 sizes that cameras also make (1280 × 960, 1600 × 1200) are left out. */
const SCREENS = new Set([
  "1334x750", "1920x1080", "2208x1242", "2560x1440",
  "2048x1536", "2160x1620", "2224x1668", "2266x1488", "2360x1640", "2388x1668", "2420x1668", "2732x2048", "2752x2064",
  "1280x720", "1280x800", "1366x768", "1440x900", "1536x864", "1600x900", "1680x1050", "1920x1200", "2560x1600", "2560x1664",
  "2880x1620", "2880x1800", "2880x1864", "2880x1920", "3024x1964", "3440x1440", "3456x2234", "3840x2160", "4480x2520", "5120x2880", "6016x3384",
]);

function screenSized(width: number, height: number): boolean {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const shape = long / short;
  return SCREENS.has(`${long}x${short}`) || (PHONE_WIDTHS.includes(short) && shape >= 1.9 && shape <= 2.4);
}

/**
 * A PNG is a screenshot when its name says so, or when it's exactly a screen's size and no camera made it. Screenshots
 * are never cut out; the seller can change that with one tap.
 */
export function looksLikeScreenshot({ name, type, width, height, camera }: {
  name: string; type?: string; width?: number; height?: number;
  /** Its EXIF names a camera. */
  camera?: boolean;
}): boolean {
  if (!/\.png$/i.test(name) && type !== "image/png") return false;
  if (SAYS_SCREENSHOT.test(name)) return true;
  return !camera && !!width && !!height && screenSized(width, height);
}

/** What a collage calls a picture, before its number. "Screenshot" only when its name says so: its size is a guess. */
export const pictureWord = (kind: Layer["kind"], name: string | undefined): "Photo" | "Screenshot" | "Upload" =>
  kind !== "screenshot" ? "Photo" : SAYS_SCREENSHOT.test(name ?? "") ? "Screenshot" : "Upload";

/** EXIF comes before the pixels, after at most a colour profile and some text. */
const HEAD_BYTES = 256 * 1024;
const MAKE = 0x010f;
const MODEL = 0x0110;

/** The PNG's EXIF names a camera's make or model. A date alone doesn't count: phones may put one in screenshots. */
export async function pngFromCamera(file: Blob): Promise<boolean> {
  try {
    const v = new DataView(await file.slice(0, HEAD_BYTES).arrayBuffer());
    if (v.getUint32(0) !== 0x89504e47) return false;
    for (let at = 8; ;) {
      const length = v.getUint32(at);
      const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => v.getUint8(at + i)));
      if (type === "IDAT") return false;
      if (type === "eXIf") {
        const exif = new DataView(v.buffer, at + 8, length);
        const little = exif.getUint16(0) === 0x4949;
        const first = exif.getUint32(4, little);
        const count = exif.getUint16(first, little);
        for (let i = 0; i < count; i++) if ([MAKE, MODEL].includes(exif.getUint16(first + 2 + i * 12, little))) return true;
        return false;
      }
      at += 12 + length;
    }
  } catch {
    // Cut short, broken, or no longer readable: nothing says a camera made it
    return false;
  }
}

/** What a photo looked like before it was marked as a screenshot. */
export interface BeforeScreenshot {
  /** Cut out, or waiting for its cutout. */
  cut: boolean;
  adjust: EditState["adjust"];
}

/** Screenshots are shown whole, with their own light. */
export const asScreenshot = (l: Layer): Layer => ({
  ...l, kind: "screenshot",
  edit: edit(l.edit, { source: { ...l.edit.source, removeBackground: false }, adjust: { brightness: 0, contrast: 0 } }),
});

/**
 * A screenshot that is a photo after all: as it was before, or cut out when it was taken for a screenshot from the
 * start. needsCutout: there is no cutout to show yet, so one has to be asked for.
 */
export function asPhoto(l: Layer, before?: BeforeScreenshot): { layer: Layer; needsCutout: boolean } {
  const cut = before?.cut ?? true;
  const made = l.edit.source.cutoutRevision !== null;
  return {
    layer: { ...l, kind: "photo", edit: edit(l.edit, { source: { ...l.edit.source, removeBackground: cut && made }, ...(before && { adjust: before.adjust }) }) },
    needsCutout: cut && !made,
  };
}
