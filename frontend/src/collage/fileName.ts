/**
 * Named as photos are: collage-laptop-ebay.jpg, by its first photo and where it's going ("-ebay-safe" for the safe
 * copy), so one collage's file never takes another's place. A second collage led by the same photo adds -2, and so on.
 */
export function collageFileName(photoName: string, place: string, format: "jpg" | "png", safe: boolean, nth = 1) {
  const base = photoName.replace(/\.[^.]+$/, "").replace(/[\s/\\&#]+/g, "-").replace(/^-+|-+$/g, "") || "photo";
  const end = safe ? (place === "ebay" ? "ebay-safe" : `${place}-ebay-safe`) : place;
  return `collage-${base}${nth > 1 ? `-${nth}` : ""}-${end}.${format}`;
}
