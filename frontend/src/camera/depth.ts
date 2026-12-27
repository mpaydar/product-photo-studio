/**
 * How far everything in a photo is (the iPhone's LiDAR): travels with its file to the server, which keeps it beside the
 * photo. Nothing here shows it, and no log names it.
 */
export interface Depth {
  /** 16-bit floats in metres, row by row from the top left of the upright photo; a hole is NaN. */
  map: Blob;
  /** The server's depth_info. */
  info: Record<string, unknown>;
}

const of = new WeakMap<File, Depth>();

export const giveDepth = (file: File, depth: Depth | undefined) => void (depth && of.set(file, depth));
export const depthOf = (file: File): Depth | undefined => of.get(file);

/** One photo's upload only: the server knows no depth for several. */
export function appendDepth(form: FormData, file: File) {
  const depth = of.get(file);
  if (!depth) return;
  form.append("depth", depth.map, "depth");
  form.append("depth_info", JSON.stringify(depth.info));
}
