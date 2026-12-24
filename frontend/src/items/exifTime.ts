/**
 * When a JPEG was taken, from its EXIF DateTimeOriginal (tag 0x9003, else DateTime 0x0132), as a local-time
 * number of ms. Only the differences between photos matter here, so the camera's time zone doesn't. Anything
 * else (HEIC, PNG, a photo without EXIF, a damaged file) gives undefined. Reads only the file's first 128 KB.
 */
export async function exifTakenAt(file: Blob): Promise<number | undefined> {
  try {
    return takenAtFrom(new DataView(await file.slice(0, 128 * 1024).arrayBuffer()));
  } catch {
    return undefined;
  }
}

export function takenAtFrom(view: DataView): number | undefined {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return undefined;
  for (let at = 2; at + 4 <= view.byteLength; ) {
    const marker = view.getUint16(at);
    if ((marker & 0xff00) !== 0xff00) return undefined;
    const length = view.getUint16(at + 2);
    // APP1 "Exif\0\0"
    if (marker === 0xffe1 && at + 10 <= view.byteLength && view.getUint32(at + 4) === 0x45786966 && view.getUint16(at + 8) === 0) {
      return fromTiff(view, at + 10, Math.min(view.byteLength, at + 2 + length));
    }
    if (marker === 0xffda) return undefined; // the picture starts: no EXIF before it
    at += 2 + length;
  }
  return undefined;
}

function fromTiff(view: DataView, start: number, end: number): number | undefined {
  const little = view.getUint16(start) === 0x4949;
  const u16 = (o: number) => view.getUint16(start + o, little);
  const u32 = (o: number) => view.getUint32(start + o, little);
  if (u16(2) !== 42) return undefined;
  /** A tag's value offset in an IFD, or undefined. */
  const find = (ifd: number, tag: number): { type: number; count: number; value: number } | undefined => {
    if (start + ifd + 2 > end) return undefined;
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (start + e + 12 > end) return undefined;
      if (u16(e) === tag) return { type: u16(e + 2), count: u32(e + 4), value: e + 8 };
    }
    return undefined;
  };
  const text = (entry: { type: number; count: number; value: number } | undefined) => {
    if (!entry || entry.type !== 2 || entry.count < 19) return undefined;
    const at = entry.count > 4 ? u32(entry.value) : entry.value;
    if (start + at + 19 > end) return undefined;
    let s = "";
    for (let i = 0; i < 19; i++) s += String.fromCharCode(view.getUint8(start + at + i));
    return s;
  };
  const ifd0 = u32(4);
  const exifPointer = find(ifd0, 0x8769);
  const original = exifPointer ? text(find(u32(exifPointer.value), 0x9003)) : undefined;
  return parse(original ?? text(find(ifd0, 0x0132)));
}

/** "2026:12:23 21:40:05" as ms, read as UTC (only differences are used). */
function parse(s: string | undefined): number | undefined {
  const m = s && /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, se] = m.map(Number);
  if (y < 1990 || mo < 1 || mo > 12) return undefined;
  return Date.UTC(y, mo - 1, d, h, mi, se);
}
