import { loadFonts, Renderer } from "../editor/render";
import { loadPicture, PREVIEW_SIDE } from "../studio/pictures";
import { photoUrl } from "../studio/server";
import { editOf } from "../studio/saveAllRun";
import type { StudioPhoto } from "../studio/photos";

/** Long side of a photo in the page: sharp on a phone, small enough that 30 items stay a few MB. */
export const PAGE_PHOTO_SIDE = 720;

/**
 * The photo as Save all would make it, drawn from the server's 1600 px previews (never the full-size file, which can
 * use up a phone's memory), on white, as a JPEG data URL to embed in the page. Says whether the photo's own
 * background is still in it.
 */
export async function embeddedPhoto(photo: StudioPhoto): Promise<{ url: string; keptBackground: boolean }> {
  if (!photo.imageId) throw new Error("This photo isn't uploaded yet.");
  const state = await editOf(photo);
  const { source, background, brush } = state;
  const full = photo.width && photo.height ? { width: photo.width, height: photo.height } : undefined;
  const originalUrl = photoUrl(photo.imageId, { revision: source.originalRevision, preview: true });
  const [picture, original, backdrop] = await Promise.all([
    loadPicture(source.removeBackground ? photoUrl(photo.imageId, { revision: source.cutoutRevision, preview: true }) : originalUrl, PREVIEW_SIDE, full),
    source.removeBackground && brush.some((s) => s.mode === "restore") ? loadPicture(originalUrl, PREVIEW_SIDE, full) : undefined,
    background.kind === "image" ? loadPicture(photoUrl(background.imageId, { preview: true }), PREVIEW_SIDE) : undefined,
    state.texts.length > 0 ? loadFonts() : undefined,
  ]);
  const drawn = document.createElement("canvas");
  new Renderer().render(drawn, state, { photo: picture, original, background: backdrop }, { maxSide: PAGE_PHOTO_SIDE });
  // A see-through background becomes white: JPEG has none
  const out = document.createElement("canvas");
  out.width = drawn.width;
  out.height = drawn.height;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("This picture is too large for this device.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(drawn, 0, 0);
  // Its own background stays: the seller is asked to check it for anything of their home
  const keptBackground = !source.removeBackground;
  return { url: out.toDataURL("image/jpeg", 0.82), keptBackground };
}
