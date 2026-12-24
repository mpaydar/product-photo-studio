import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyListing, type Listing } from "../listing/listing";
import type { StudioPhoto } from "../studio/photos";

const state = vi.hoisted(() => ({
  photos: [] as StudioPhoto[],
  entries: {} as Record<string, { listing: Listing; unsent: object; open: boolean }>,
}));

vi.mock("../studio/photos", () => ({ usePhotos: () => ({ photos: state.photos, loaded: true }) }));
vi.mock("../listing/listings", () => {
  const useListings = (pick: (s: { entries: typeof state.entries; items: Record<string, string> }) => unknown) => pick({ entries: state.entries, items: {} });
  useListings.getState = () => ({ load: async () => {} });
  const entryFor = (s: { entries: typeof state.entries }, key: string) => s.entries[key];
  return { useListings, entryFor };
});
vi.mock("../studio/saveAllRun", () => ({
  stillProcessing: (p: StudioPhoto) => !p.imageId || ["uploading", "waiting", "removing"].includes(p.status),
  finishedPhoto: async () => new File([], "x.jpg"),
  NotDrawn: class extends Error {},
}));

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
const { PrintScreen } = await import("./PrintScreen");

const photo = (key: string, name: string): StudioPhoto => ({ key, name, imageId: `id-${key}`, status: "ready" });

function render() {
  state.photos = [photo("p1", "IMG_2041.jpg"), photo("p2", "speaker.png"), photo("p3", "phone.jpeg")];
  state.entries = {
    p1: { listing: { ...emptyListing(), brand: "Dell", model: "Latitude E6430" }, unsent: {}, open: false },
    p3: { listing: { ...emptyListing(), title: { ebay: "Pixel 7 128GB" } }, unsent: {}, open: false },
  };
  return renderToStaticMarkup(<PrintScreen />);
}

const classOf = (tag: string) => /class="([^"]*)"/.exec(tag)?.[1].split(/\s+/) ?? [];
// Tailwind's spacing is 4 px a step: 11 is 44 px
const atLeast44 = (classes: string[], axis: "h" | "w") =>
  classes.some((c) => {
    const m = new RegExp(`^(?:min-${axis}-|${axis}-|size-)(\\d+(?:\\.\\d+)?)$`).exec(c);
    return (m && Number(m[1]) >= 11) || (axis === "w" && /^(w-full|flex-1|min-w-40)$/.test(c));
  });

describe("PrintScreen", () => {
  const html = render();

  it("names items by their draft title, else by the file name", () => {
    expect(html).toContain("Dell Latitude E6430");
    expect(html).toContain("Pixel 7 128GB");
    expect(html).toContain(">speaker<");
    expect(html).not.toContain("IMG_2041");
  });

  it("makes every touch target at least 44 x 44 px", () => {
    const tags = html.match(/<(button|a|select|textarea|input)\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(20);
    for (const tag of tags) {
      if (/type="checkbox"/.test(tag)) continue; // Tapped through its label, checked below
      const classes = classOf(tag);
      expect(atLeast44(classes, "h") && atLeast44(classes, "w"), tag).toBe(true);
    }
    const labels = html.match(/<label\b[^>]*>(?=<input type="checkbox")/g) ?? [];
    expect(labels).toHaveLength(3);
    for (const tag of labels) expect(atLeast44(classOf(tag), "h") && atLeast44(classOf(tag), "w"), tag).toBe(true);
    // The star in particular, once 43 px wide
    const stars = html.match(/<button[^>]*aria-label="Feature [^"]*"[^>]*>/g) ?? [];
    expect(stars).toHaveLength(3);
    for (const star of stars) expect(classOf(star)).toContain("min-w-11");
  });

  it("numbers the pages counting the cover", () => {
    // 3 items at 3 a page: the cover and one page, so the PDF has 2 pages
    expect(html).toContain("Page 2 of 2");
    expect(html).not.toContain("Page 1 of 1");
  });
});
