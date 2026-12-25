/**
 * When a photo from the live view was taken, written into it as EXIF, as a phone's camera does: DateTimeOriginal
 * (local time) and OffsetTimeOriginal (its zone). A still drawn from the video has no EXIF, so without this the
 * server's taken_at (batch_work._taken_at reads 0x9003 and 0x9011) is empty, and a saved photo picked again later
 * can't be grouped by time. Only the time: nothing about the person or place. A JPEG with EXIF already (the iPhone
 * app's) is left as it is.
 */

/** The APP1 segment: "Exif\0\0", a big-endian TIFF with IFD0 → Exif IFD { 0x9003, 0x9011 }. */
export function exifTimeSegment(at: Date): Uint8Array<ArrayBuffer> {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const when = `${at.getFullYear()}:${p(at.getMonth() + 1)}:${p(at.getDate())} ${p(at.getHours())}:${p(at.getMinutes())}:${p(at.getSeconds())}\0`;
  const off = -at.getTimezoneOffset();
  const zone = `${off < 0 ? "-" : "+"}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}\0`;
  // Offsets from the TIFF header: IFD0 at 8 (18 bytes), the Exif IFD at 26 (30 bytes), then the two texts
  const tiff = new Uint8Array(8 + 18 + 30 + when.length + zone.length);
  const v = new DataView(tiff.buffer);
  v.setUint16(0, 0x4d4d); // "MM"
  v.setUint16(2, 42);
  v.setUint32(4, 8);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    v.setUint16(at, tag);
    v.setUint16(at + 2, type);
    v.setUint32(at + 4, count);
    v.setUint32(at + 8, value);
  };
  v.setUint16(8, 1);
  entry(10, 0x8769, 4, 1, 26); // the Exif IFD
  v.setUint32(22, 0);
  v.setUint16(26, 2);
  entry(28, 0x9003, 2, when.length, 56);
  entry(40, 0x9011, 2, zone.length, 56 + when.length);
  v.setUint32(52, 0);
  for (let i = 0; i < when.length; i++) tiff[56 + i] = when.charCodeAt(i);
  for (let i = 0; i < zone.length; i++) tiff[56 + when.length + i] = zone.charCodeAt(i);
  const seg = new Uint8Array(4 + 6 + tiff.length);
  const s = new DataView(seg.buffer);
  s.setUint16(0, 0xffe1);
  s.setUint16(2, 2 + 6 + tiff.length);
  seg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4); // "Exif\0\0"
  seg.set(tiff, 10);
  return seg;
}

/** Where to put the segment: after a JFIF APP0 if there is one, else right after SOI; undefined if it has EXIF. */
function placeFor(bytes: Uint8Array): number | undefined {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || v.getUint16(0) !== 0xffd8) return undefined;
  let place = 2;
  for (let at = 2; at + 4 <= bytes.length; ) {
    const marker = v.getUint16(at);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break;
    const len = v.getUint16(at + 2);
    if (marker === 0xffe1 && at + 10 <= bytes.length && v.getUint32(at + 4) === 0x45786966) return undefined;
    if (marker === 0xffe0 && at === 2) place = at + 2 + len;
    at += 2 + len;
  }
  return place;
}

/** The JPEG with its taken time written in; the same blob when it isn't a JPEG or already has EXIF. */
export async function withTakenAt(blob: Blob, at: Date): Promise<Blob> {
  if (blob.type && blob.type !== "image/jpeg") return blob;
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const place = placeFor(bytes);
    if (place === undefined) return blob;
    return new Blob([bytes.subarray(0, place), exifTimeSegment(at), bytes.subarray(place)], { type: "image/jpeg" });
  } catch {
    return blob;
  }
}
