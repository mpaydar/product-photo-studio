import { expect, it } from "vitest";
import { emptyListing, type Listing } from "./listing";
import { soldSearchUrl } from "./soldSearch";

const item = (l: Partial<Listing>) => ({ ...emptyListing(), ...l });
const parse = (url: string) => {
  const u = new URL(url);
  const q = u.searchParams.get("_nkw")!;
  return { u, q, words: q.split(" -")[0], minus: q.split(" -").slice(1), p: (k: string) => u.searchParams.get(k) };
};

it("laptop: sold and completed, US, laptop category, accessories left out, minimum price, used", () => {
  const { u, words, minus, p } = parse(soldSearchUrl(item({ category: "laptop", brand: "Lenovo", model: "ThinkPad T480 16 gb 512gb", condition: "used_good", included: ["Charger"] }), "x"));
  expect(u.origin + u.pathname).toBe("https://www.ebay.com/sch/i.html");
  expect(words).toBe("Lenovo ThinkPad T480 16GB 512GB");
  // The parent "Laptops & Netbooks", so MacBooks are found too
  expect([p("LH_Sold"), p("LH_Complete"), p("LH_PrefLoc"), p("_sacat"), p("_udlo"), p("LH_ItemCondition")]).toEqual(["1", "1", "1", "175672", "60", "3000"]);
  expect(minus).toEqual(expect.arrayContaining(['"box only"', '"empty box"', "broken", '"for parts"', '"charger only"', "motherboard"]));
  // Words good listings use stay in: "with charger", "see photos", "read description"
  expect(minus).not.toEqual(expect.arrayContaining(["charger"]));
  expect(minus.some((w) => /^(box|photo|"read"|replacement)$/.test(w))).toBe(false);
});

it("phone: the model already names the brand once; new and sealed; boxed listings stay in", () => {
  const { words, minus, p } = parse(soldSearchUrl(item({ category: "phone", brand: "Apple", model: "Apple iPhone 13 128 GB", condition: "new_sealed", included: ["Original box"] }), "x"));
  expect(words).toBe("Apple iPhone 13 128GB");
  expect(p("_sacat")).toBe("9355");
  expect(p("LH_ItemCondition")).toBe("1000");
  expect(minus).not.toContain("box");
  expect(minus).toEqual(expect.arrayContaining(['"case only"', "housing"]));
  expect(minus).not.toContain("case");
});

it("console: an edition stays in the search, controller-only and game-only listings are left out", () => {
  const { words, minus, p } = parse(soldSearchUrl(item({ category: "console", brand: "Sony", model: "PlayStation 5 Digital Edition", condition: "used_like_new" }), "x"));
  expect(words).toBe("Sony PlayStation 5 Digital Edition");
  expect(minus).toEqual(expect.arrayContaining(['"controller only"', '"game only"', "faceplate", '"stand only"']));
  // A PS5 comes with its stand
  expect(minus).not.toContain("stand");
  expect([p("_sacat"), p("_udlo"), p("LH_ItemCondition")]).toEqual(["139971", "30", "3000"]);
});

it("headphones: a word in the model is never left out", () => {
  const { words, minus, p } = parse(soldSearchUrl(item({ category: "headphones", brand: "Apple", model: "AirPods Pro 2 with MagSafe Case", condition: "open_box" }), "x"));
  expect(words).toBe("Apple AirPods Pro 2 with MagSafe Case");
  expect(minus).not.toContain("case");
  expect(minus).toEqual(expect.arrayContaining(['"ear pads"', "cushions", '"left earbud"']));
  expect([p("_sacat"), p("_udlo"), p("LH_ItemCondition")]).toEqual(["112529", "15", "1500"]);
});

it("camera sold for parts: parts listings are what to compare with, and no minimum price", () => {
  const { words, minus, p } = parse(soldSearchUrl(item({ category: "camera", brand: "Canon", model: "EOS Rebel T7 24.1 mp", condition: "used_fair", tested: "no" }), "x"));
  expect(words).toBe("Canon EOS Rebel T7 24.1MP");
  expect(minus.some((w) => /parts|broken|cracked/.test(w))).toBe(false);
  expect(minus).toEqual(expect.arrayContaining(['"lens only"', '"battery only"']));
  expect(p("_udlo")).toBeNull();
  expect(p("LH_ItemCondition")).toBe("7000");
  expect(p("_sacat")).toBe("31388");
});

it("tablet without a model: the title is searched, and no condition filter before the seller answers", () => {
  const { words, minus, p } = parse(soldSearchUrl(item({ category: "tablet", brand: "Samsung" }), "Samsung Galaxy Tab S8 Tablet"));
  expect(words).toBe("Samsung Galaxy Tab S8 Tablet");
  expect(minus).toEqual(expect.arrayContaining(['"stylus only"', '"keyboard only"']));
  expect([p("_sacat"), p("_udlo"), p("LH_ItemCondition")]).toEqual(["171485", "30", null]);
});

it("other: no eBay category or minimum, only the common words", () => {
  const { p, minus } = parse(soldSearchUrl(item({ category: "other", category_other: "Drone", brand: "DJI", model: "Mini 3" }), "x"));
  expect([p("_sacat"), p("_udlo")]).toEqual([null, null]);
  expect(minus).toContain("broken");
});

it("watch: an Apple Watch's own words (Aluminum Case, Sport Band) stay in", () => {
  const { minus, p } = parse(soldSearchUrl(item({ category: "watch", brand: "Apple", model: "Watch Series 8 45mm Aluminum Case", condition: "used_good" }), "x"));
  expect(minus).not.toEqual(expect.arrayContaining(["case"]));
  expect(minus).not.toContain("band");
  expect(minus).toEqual(expect.arrayContaining(['"band only"']));
  expect([p("_sacat"), p("_udlo")]).toEqual(["178893", "15"]);
});
