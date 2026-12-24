import { describe, expect, it } from "vitest";
import { cardsLeft, doneAfter, firstCard, foundIn, marketsFor, nextCard, nextStep, keptLines, buildDescription, buildTitle, categoryOfGuess, emptyListing, itemName, marketCondition, readiness, TITLE_LIMIT, type Listing } from "./listing";

const t480 = (l: Partial<Listing>): Listing => ({ ...emptyListing(), category: "laptop", brand: "Lenovo", model: "ThinkPad T480", ...l });

describe("title", () => {
  it("follows the template", () => {
    expect(buildTitle(t480({ tested: "yes", included: ["Charger"] }))).toBe("Lenovo ThinkPad T480 Laptop – With Charger");
    expect(buildTitle(t480({ condition: "for_parts", tested: "no" }))).toBe("For Parts: Lenovo ThinkPad T480 Laptop");
    expect(buildTitle(t480({ tested: "untested" }))).toBe("Lenovo ThinkPad T480 Laptop");
  });
  it("has no condition words: those are eBay's item specifics", () => {
    for (const condition of ["new_sealed", "open_box", "used_like_new", "used_good", "used_fair"] as const) {
      for (const tested of ["yes", "issue", "untested"] as const) {
        expect(buildTitle(t480({ condition, tested }))).not.toMatch(/tested|works|new|used|open box|condition|description/i);
      }
    }
  });
  it("leaves out what wasn't answered, and Only the item", () => {
    expect(buildTitle(t480({ included: ["Only the item"] }))).toBe("Lenovo ThinkPad T480 Laptop");
    expect(buildTitle({ ...emptyListing(), category: "other", category_other: "Speaker" })).toBe("Speaker");
  });
  it("fits 80, dropping parts from the end, brand and model first", () => {
    // The freed room now fits what's included
    const fits = buildTitle(t480({ tested: "yes", included: ["Charger", "Original box", "Case", "Mouse", "Manuals"] }));
    expect(fits).toBe("Lenovo ThinkPad T480 Laptop – With Charger, Original box, Case, Mouse, Manuals");
    const long = buildTitle(t480({ tested: "yes", included: ["Charger", "Original box", "Case", "Mouse", "Manuals", "Docking station", "Bag"] }));
    expect(long.length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(long).toBe("Lenovo ThinkPad T480 Laptop");
    const huge = buildTitle(t480({ model: "X".repeat(30) + " " + "Y".repeat(70) }));
    expect(huge.length).toBeLessThanOrEqual(TITLE_LIMIT);
    expect(huge.startsWith("Lenovo XXX")).toBe(true);
  });
});

describe("description", () => {
  it("opens with the item on eBay and Facebook alike (UX): then Tested, then the condition", async () => {
    const { listingText } = await import("./listingText");
    const l = t480({ condition: "used_good", tested: "yes", included: ["Charger"] });
    for (const market of ["ebay", "facebook"] as const) {
      const text = listingText(l, market);
      const start = text.indexOf("Lenovo ThinkPad T480 laptop. Tested: turns on and works. Condition: used, good.");
      expect(start, market).toBeGreaterThanOrEqual(0);
      expect(text.indexOf("Tested:"), market).toBeGreaterThan(text.indexOf("Lenovo ThinkPad T480 laptop."));
    }
    // With no brand or model, it still opens with what it is
    expect(buildDescription({ ...emptyListing(), category: "laptop", tested: "yes" }).startsWith("Laptop. Tested: turns on and works.")).toBe(true);
  });
  it("says only what was answered", () => {
    expect(buildDescription(t480({ condition: "used_good", tested: "yes", included: ["Charger"] }))).toBe(
      "Lenovo ThinkPad T480 laptop. Tested: turns on and works. Condition: used, good. Included: the laptop and its charger. Anything not listed is not included. The photos show the actual item.",
    );
  });
  it("words an issue and untested honestly", () => {
    expect(buildDescription(t480({ tested: "issue", issue_note: "the battery holds 1 hour." }))).toContain("Works, with one issue: the battery holds 1 hour.");
    expect(buildDescription(t480({ tested: "untested" }))).toContain("Not tested; sold as is.");
  });
  it("leads with for parts, and never says used good with it", () => {
    const d = buildDescription(t480({ condition: "for_parts", tested: "no" }));
    expect(d.startsWith("For parts / not working. Lenovo ThinkPad T480 laptop.")).toBe(true);
    expect(d).not.toContain("Condition:");
  });
});

describe("conditions per marketplace", () => {
  it("puts eBay's grade in a condition note", () => {
    expect(marketCondition("ebay", "used_good")).toEqual({ value: "Used", note: "Good" });
    expect(marketCondition("ebay", "for_parts")).toEqual({ value: "For parts or not working" });
  });
  it("maps Mercari and Swappa conditions; Swappa has none for a broken item", () => {
    expect(marketCondition("mercari", "for_parts")).toEqual({ value: "Poor" });
    expect(marketCondition("mercari", "used_like_new")).toEqual({ value: "Like New" });
    expect(marketCondition("swappa", "for_parts")).toBeNull();
    expect(marketCondition("swappa", "open_box")).toEqual({ value: "Mint" });
    expect(marketCondition("facebook", "open_box")).toEqual({ value: "Used – Like New" });
  });
});

describe("readiness", () => {
  it("counts five equal parts, extras never", () => {
    expect(readiness(emptyListing(), false)).toBe(0);
    expect(readiness(t480({}), false)).toBe(20);
    expect(readiness(t480({ model: "x", issue_note: "y" }), true)).toBe(40);
    expect(readiness(t480({ condition: "used_good", tested: "yes", included: ["Charger"] }), true)).toBe(100);
  });
});

it("maps only categories we sell", () => {
  expect(categoryOfGuess("laptop")).toBe("laptop");
  expect(categoryOfGuess("monitor")).toBe("monitor");
  expect(categoryOfGuess("other")).toBeNull();
  expect(categoryOfGuess(null)).toBeNull();
});

it("needs no brand: many items have none", () => {
  const cable = t480({ category: "other", category_other: "HDMI cable", brand: null, model: null, condition: "used_good", tested: "yes", included: ["Only the item"] });
  expect(readiness(cable, true)).toBe(100);
  expect(nextStep(cable, true)).toBeUndefined();
});

describe("half an answer isn't an answer", () => {
  const done = ["what", "brand", "condition"];
  const half = t480({ condition: "used_good", tested: "issue", issue_note: null, cards_done: done });
  it("an issue nobody named is asked for, and counted, until it's typed or skipped", () => {
    expect(firstCard(half)).toBe(3);
    expect(firstCard({ ...half, issue_note: "  " })).toBe(3);
    expect(cardsLeft(half)).toBe(2);
    expect(firstCard({ ...half, issue_note: "battery lasts 1 hour" })).toBe(4);
    const skipped = { ...half, cards_done: [...done, "tested"] };
    expect(firstCard(skipped)).toBe(4);
    expect(cardsLeft(skipped)).toBe(1);
    expect(cardsLeft({ ...skipped, included: ["Charger"], cards_done: [...done, "tested", "included"] })).toBe(0);
  });
  it("a brand without a model too: Add later counts as skipped", () => {
    const brand = t480({ model: null, cards_done: ["what"] });
    expect(firstCard(brand)).toBe(1);
    expect(cardsLeft(brand)).toBe(4);
    expect(firstCard({ ...brand, cards_done: ["what", "brand"] })).toBe(2);
    expect(firstCard(t480({ model: "T480", cards_done: ["what"] }))).toBe(2);
  });
  it("coming back to a skipped question and answering half of it opens it again", () => {
    const all = [...done, "tested", "included"];
    expect(doneAfter(all, "tested", false)).toEqual([...done, "included"]);
    expect(firstCard({ ...half, cards_done: doneAfter(all, "tested", false) })).toBe(3);
    expect(doneAfter(done, "tested", true)).toEqual([...done, "tested"]);
    expect(doneAfter(all, "tested", true)).toEqual(all);
  });
  it("what's answered without its card, such as For parts for one that doesn't work, isn't left", () => {
    expect(cardsLeft(t480({ condition: "for_parts", tested: "no", cards_done: ["what", "brand", "tested"] }))).toBe(1);
  });
});

describe("where the questions go on", () => {
  const all = ["what", "brand", "condition", "tested", "included"];
  it("starts at the first question without an answer, in the cards' order", () => {
    expect(firstCard(undefined)).toBe(0);
    expect(firstCard(t480({ cards_done: ["what", "brand"] }))).toBe(2);
    // Condition was skipped, and included not reached yet
    expect(firstCard(t480({ tested: "yes", cards_done: ["what", "brand", "condition", "tested"] }))).toBe(2);
  });
  it("then goes past what's answered", () => {
    const l = t480({ condition: "used_good", tested: "yes", cards_done: ["what", "brand", "condition", "tested"] });
    expect(nextCard(l, 2)).toBe(4);
    expect(nextCard({ ...l, included: ["Charger"] }, 2)).toBeUndefined();
  });
  it("goes on after a skipped question, not back to it", () => {
    expect(nextCard(t480({ cards_done: ["what", "brand", "condition"] }), 2)).toBe(3);
  });
  it("asks for the brand once: it's optional", () => {
    expect(firstCard(t480({ brand: null, cards_done: ["what"] }))).toBe(1);
    expect(firstCard(t480({ brand: null, condition: "used_good", included: ["Charger"], cards_done: all }))).toBe(3);
    expect(firstCard(t480({ condition: "used_good", tested: "yes", included: ["Charger"], cards_done: all }))).toBe(0);
  });
});

describe("kept lines", () => {
  it("has a short line for under the heading", () => {
    expect(keptLines(new Date(2026, 11, 30, 10).getTime(), 168, new Date(2026, 11, 23)).short).toBe("Kept until Wed, Dec 30");
    expect(keptLines(undefined, 168).short).toBe("Kept for 7 days");
    expect(keptLines(undefined, undefined).short).toBeUndefined();
  });
  const now = new Date(2026, 11, 22, 10);
  it("shows the server's date, and the setting's length", () => {
    expect(keptLines(new Date(2026, 11, 29, 9).getTime(), 168, now)).toEqual({
      kept: "Kept with this photo until Tue, Dec 29. Copy it into your listing before then.",
      more: "Opening the photo again keeps it 7 more days.",
      short: "Kept until Tue, Dec 29",
    });
  });
  it("adds the year only when it isn't this year", () => {
    expect(keptLines(new Date(2027, 0, 2).getTime(), undefined, now).kept).toContain("until Sat, Jan 2, 2027.");
  });
  it("falls back to the length, then to nothing", () => {
    expect(keptLines(undefined, 168, now).kept).toBe("Kept with this photo for 7 days. Copy it into your listing before then.");
    expect(keptLines(undefined, 24, now).kept).toBe("Kept with this photo for 24 hours. Copy it into your listing before then.");
    expect(keptLines(undefined, undefined, now)).toEqual({});
  });
});

describe("the item's name in the header", () => {
  it("is brand and model, else what it is, else Untitled item; never the file name", () => {
    expect(itemName(t480({}))).toBe("Lenovo ThinkPad T480");
    expect(itemName({ ...emptyListing(), category: "laptop" })).toBe("Laptop");
    expect(itemName(emptyListing())).toBe("Untitled item");
    expect(itemName(undefined)).toBe("Untitled item");
  });
});

describe("the readiness row's next step", () => {
  it("names the first missing answer, in readiness's order", () => {
    expect(nextStep(emptyListing(), true)).toBe("Say what it is to finish");
    expect(nextStep(t480({}), true)).toBe("Add the condition to finish");
    expect(nextStep(t480({ condition: "used_good", tested: "yes" }), true)).toBe("Add what's included to finish");
  });
  it("is done when every answer is there and the photo is ready", () => {
    const all = t480({ condition: "used_good", tested: "yes", included: ["Charger"] });
    expect(nextStep(all, false)).toBe("The photo is almost ready");
    expect(nextStep(all, true)).toBeUndefined();
    expect(readiness(all, true)).toBe(100);
  });
});

describe("serials found in the listing", () => {
  const text = "Apple MacBook Air M1. S/N: C02XK1ABCD12, IMEI 356938035643809 in the box.";
  it("quotes what was found, in order, once each", () => {
    const at = (part: string) => ({ start: text.indexOf(part), end: text.indexOf(part) + part.length });
    expect(foundIn(text, [at("356938035643809"), at("S/N: C02XK1ABCD12"), at("356938035643809")])).toEqual(["S/N: C02XK1ABCD12", "356938035643809"]);
  });
  it("cuts a long find and ignores positions outside the text", () => {
    expect(foundIn("x".repeat(40), [{ start: 0, end: 40 }])).toEqual([`${"x".repeat(23)}…`]);
    expect(foundIn("short", [{ start: 10, end: 20 }])).toEqual([]);
  });
});

describe("the marketplace tabs", () => {
  it("offers eBay, Facebook and Mercari, and Swappa only for phones, laptops and consoles", () => {
    expect(marketsFor(t480({}))).toEqual(["ebay", "facebook", "mercari", "swappa"]);
    expect(marketsFor(t480({ category: "headphones" }))).toEqual(["ebay", "facebook", "mercari"]);
    expect(marketsFor(emptyListing())).toEqual(["ebay", "facebook", "mercari"]);
  });
});

describe("short title for Facebook and OfferUp", () => {
  it("brand, model, the kind in lower case, then with the main included item", () => {
    const fb = buildTitle(t480({ tested: "yes", condition: "used_good", included: ["Charger", "Case"] }), "facebook");
    expect(fb).toBe("Lenovo ThinkPad T480 laptop with charger");
    expect(fb).toHaveLength(40);
    expect(buildTitle(t480({ included: ["Charger"] }), "offerup")).toBe("Lenovo ThinkPad T480 laptop with charger");
    expect(fb).not.toMatch(/–|tested|works|used|new|good/i);
  });
  it("a long name drops with …, then the kind, then cuts at a word", () => {
    const long = { ...t480({ included: ["Power adapter"] }), brand: "Microsoft", model: "Surface Laptop Studio 2 Intel Core i7" };
    expect(buildTitle(long, "facebook")).toBe("Microsoft Surface Laptop Studio 2 Intel Core i7");
    const longer = { ...long, model: "Surface Laptop Studio 2 Intel Core i7 64GB RAM 2TB SSD" };
    const t = buildTitle(longer, "facebook");
    expect(t.length).toBeLessThanOrEqual(50);
    expect(t).not.toMatch(/laptop$|with/);
  });
  it("only the item: no with; for parts stays (Facebook has no such condition)", () => {
    expect(buildTitle(t480({ included: ["Only the item"] }), "facebook")).toBe("Lenovo ThinkPad T480 laptop");
    expect(buildTitle(t480({ condition: "for_parts", tested: "no" }), "facebook")).toBe("For parts: Lenovo ThinkPad T480 laptop");
  });
  it("other markets keep the eBay title within 80", () => {
    const e = buildTitle(t480({ included: ["Charger"] }));
    expect(buildTitle(t480({ included: ["Charger"] }), "mercari")).toBe(e);
    expect(buildTitle(t480({ included: ["Charger"] }), "swappa").length).toBeLessThanOrEqual(80);
  });
});
