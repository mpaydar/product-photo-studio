import { describe, expect, it } from "vitest";
import { catalogPageCount, categoriesLine, clampPerPage, dateText, hasDraft, hoursText, itemTitle, pageLabel, paginate, pickFeatured, priceText, whereLines } from "./plan";
import { emptyListing, type Listing } from "../listing/listing";
import { flagOn } from "../lib/flags";

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i + 1}` }));
const sizes = (n: number, per: number) => paginate(items(n), per).map((p) => p.length);

describe("paginate", () => {
  it("holds 2 to 4 items a page", () => {
    expect(clampPerPage(1)).toBe(2);
    expect(clampPerPage(9)).toBe(4);
    expect(sizes(8, 4)).toEqual([4, 4]);
    expect(sizes(6, 3)).toEqual([3, 3]);
    expect(sizes(5, 2)).toEqual([2, 2, 1]);
  });
  it("never leaves one lonely item on the last page", () => {
    expect(sizes(4, 3)).toEqual([2, 2]);
    expect(sizes(7, 3)).toEqual([3, 2, 2]);
    expect(sizes(9, 4)).toEqual([3, 3, 3]);
    expect(sizes(5, 4)).toEqual([3, 2]);
  });
  it("keeps every item once, in the seller's order", () => {
    for (let n = 0; n <= 25; n++) for (const per of [2, 3, 4]) {
      const pages = paginate(items(n), per);
      expect(pages.flat().map((i) => i.key)).toEqual(items(n).map((i) => i.key));
      for (const p of pages) expect(p.length).toBeLessThanOrEqual(per);
      if (n >= 2 && per >= 3) for (const p of pages) expect(p.length).toBeGreaterThanOrEqual(2);
    }
  });
  it("is empty for no items, and one page for one", () => {
    expect(paginate([], 3)).toEqual([]);
    expect(sizes(1, 3)).toEqual([1]);
  });
});

describe("pickFeatured", () => {
  const keys = (l: { key: string }[]) => l.map((i) => i.key);
  it("uses the seller's marks in the seller's order, not the order they were marked", () => {
    expect(keys(pickFeatured(items(8), ["k6", "k2", "k4"]))).toEqual(["k2", "k4", "k6"]);
  });
  it("keeps at most 6", () => {
    expect(keys(pickFeatured(items(10), ["k9", "k8", "k7", "k6", "k5", "k4", "k3", "k2"]))).toEqual(["k2", "k3", "k4", "k5", "k6", "k7"]);
    expect(pickFeatured(items(10), [])).toHaveLength(6);
  });
  it("fills to 3 from the top of the seller's order when too few are marked", () => {
    expect(keys(pickFeatured(items(8), ["k5"]))).toEqual(["k1", "k2", "k5"]);
    expect(keys(pickFeatured(items(8), []))).toEqual(["k1", "k2", "k3", "k4", "k5", "k6"]);
  });
  it("ignores marks for items that are gone, and gives all when under 3 exist", () => {
    expect(keys(pickFeatured(items(8), ["zz", "k3", "k4", "k8"]))).toEqual(["k3", "k4", "k8"]);
    expect(keys(pickFeatured(items(2), []))).toEqual(["k1", "k2"]);
  });
});

describe("priceText", () => {
  it("shows nothing unless the seller typed a price", () => {
    expect(priceText(undefined)).toBe("");
    expect(priceText("")).toBe("");
    expect(priceText("   ")).toBe("");
  });
  it("shows what was typed, with a $ on a bare number", () => {
    expect(priceText("25")).toBe("$25");
    expect(priceText(" 7.50 ")).toBe("$7.50");
    expect(priceText("1,200")).toBe("$1,200");
    expect(priceText("$5")).toBe("$5");
    expect(priceText("Make an offer")).toBe("Make an offer");
  });
});

describe("sale details", () => {
  it("writes the date and hours", () => {
    expect(dateText("2026-12-27")).toBe("Sunday, December 27");
    expect(dateText("nope")).toBe("");
    expect(hoursText({ start: "08:00", end: "14:30" })).toBe("8:00 AM – 2:30 PM");
    expect(hoursText({ start: "", end: "" })).toBe("");
    expect(hoursText({ start: "12:00", end: "" })).toBe("Starts 12:00 PM");
  });
  it("prints an exact address only when the seller typed one", () => {
    const base = { address: "", crossStreets: "Elm St & 4th Ave", zip: "12345", area: "Northside" };
    expect(whereLines(base)).toEqual(["Near Elm St & 4th Ave", "Northside 12345"]);
    expect(whereLines({ ...base, address: "10 Elm St" })[0]).toBe("10 Elm St");
  });
  it("names categories", () => {
    expect(categoriesLine(["Laptop", "Phone", "Laptop", undefined])).toBe("Laptops, Phones and more");
    expect(categoriesLine([])).toBe("");
  });
});

describe("flag", () => {
  it("is off by default and on only when set", () => {
    expect(flagOn("printCatalog", { getItem: () => null })).toBe(false);
    expect(flagOn("printCatalog", { getItem: (k) => (k === "flag.printCatalog" ? "1" : null) })).toBe(true);
  });
});

describe("item titles", () => {
  const draft = (patch: Partial<Listing>): Listing => ({ ...emptyListing(), ...patch });
  it("prefers the listing draft's title to the file name", () => {
    expect(itemTitle(draft({ brand: "Dell", model: "Latitude E6430" }), "IMG_2041.jpg")).toBe("Dell Latitude E6430");
    expect(itemTitle(draft({ brand: "Dell", model: "Latitude E6430", title: { ebay: "  Dell Latitude E6430 14in  " } }), "IMG_2041.jpg")).toBe("Dell Latitude E6430 14in");
    expect(itemTitle(draft({ title: { facebook: "Dell Latitude E6430" } }), "IMG_2041.jpg")).toBe("Dell Latitude E6430");
    expect(hasDraft(draft({ title: { ebay: "Dell Latitude E6430" } }))).toBe(true);
  });
  it("falls back to the file name without its extension", () => {
    expect(itemTitle(undefined, "IMG_2041.jpg")).toBe("IMG_2041");
    expect(itemTitle(draft({}), "dell.laptop.HEIC")).toBe("dell.laptop");
    expect(itemTitle(draft({ title: { ebay: "   ", facebook: null } }), "IMG_2041.jpeg")).toBe("IMG_2041");
    expect(hasDraft(draft({}))).toBe(false);
  });
});

describe("page numbers", () => {
  it("count the cover, so the last footer is the PDF's page count", () => {
    for (let n = 1; n <= 25; n++) for (const per of [2, 3, 4]) {
      const pages = paginate(items(n), per);
      // The PDF holds the cover and one sheet per page of items
      const pdfPages = 1 + pages.length;
      expect(catalogPageCount(pages.length)).toBe(pdfPages);
      expect(pageLabel(pages.length - 1, pages.length)).toBe(`Page ${pdfPages} of ${pdfPages}`);
    }
    expect(pageLabel(0, 1)).toBe("Page 2 of 2");
    expect(pageLabel(0, 3)).toBe("Page 2 of 4");
    expect(catalogPageCount(0)).toBe(1);
  });
});
