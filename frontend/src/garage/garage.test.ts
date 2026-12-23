import { describe, expect, it } from "vitest";
import { emptyListing, type Listing } from "../listing/listing";
import { draftDescription, draftTitle, garageCandidates } from "./items";
import { buildGaragePage, dayText, emptySale, escapeHtml, findHandles, pageFileName, priceText, shownAddress, timeText, whenText, withoutHandles, type GarageItem, type GarageSale } from "./page";

/** A generated 1×1 PNG: no real photo. */
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const sale = (s: Partial<GarageSale> = {}): GarageSale => ({ ...emptySale(), crossStreets: "Elm St & 3rd Ave", zip: "94110", ...s });
const item = (i: Partial<GarageItem> = {}): GarageItem => ({ title: "Desk lamp", description: "Works.", price: "", ...i });

describe("escaping", () => {
  it("shows a <script> title as text, never as markup", () => {
    const evil = `<script>alert("hi")</script>`;
    const html = buildGaragePage(sale({ title: evil, notes: evil, crossStreets: evil }), [item({ title: evil, description: evil })]);
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt;");
    // In the <title>, the <h1>, the photo's alt and the card
    expect(html.split("&lt;script&gt;").length - 1).toBeGreaterThanOrEqual(5);
  });
  it("escapes attribute quotes and tag-like text everywhere", () => {
    const html = buildGaragePage(sale({ title: `"><img src=x onerror=alert(1)>` }), [item({ title: `" onload="x`, photo: PIXEL })]);
    expect(html).not.toMatch(/<img src=x/);
    // Every tag in the page is one of ours: none carries an event handler
    for (const [tag] of html.matchAll(/<[a-z][^>]*>/gi)) expect(tag.replace(/"[^"]*"/g, '""')).not.toMatch(/\son[a-z]+=/i);
    expect(html).toContain('alt="&quot; onload=&quot;x"');
  });
  it("escapes the five characters", () => {
    expect(escapeHtml(`a&b<c>d"e'f`)).toBe("a&amp;b&lt;c&gt;d&quot;e&#39;f");
  });
});

describe("address rule", () => {
  const address = "123 Example Ln";
  it("shows the exact address only when typed AND Show exact address is ticked", () => {
    const cases: [string, boolean, boolean][] = [
      ["", false, false],
      ["", true, false],
      [address, false, false],
      [address, true, true],
      ["   ", true, false],
    ];
    for (const [exactAddress, showExactAddress, shown] of cases) {
      const s = sale({ exactAddress, showExactAddress });
      const html = buildGaragePage(s, [item()]);
      expect(shownAddress(s) !== undefined).toBe(shown);
      expect(html.includes(address)).toBe(shown);
      // The cross streets and ZIP are always there
      expect(html).toContain("Near Elm St &amp; 3rd Ave · 94110");
    }
  });
  it("starts hidden", () => {
    expect(emptySale().showExactAddress).toBe(false);
    expect(emptySale().exactAddress).toBe("");
  });
});

describe("price", () => {
  it("shows no price unless the seller typed one", () => {
    const html = buildGaragePage(sale(), [item({ description: "Model 4000, 2 cables, 3 years old." }), item({ title: "Mixer 500W", price: "" }), item({ price: "   " }), item({ price: "free?" })]);
    expect(html).not.toContain("$");
    expect(html).not.toContain('class="price"');
  });
  it("shows the seller's own price as typed", () => {
    const html = buildGaragePage(sale(), [item({ price: "25" }), item({ price: "$7.50" })]);
    expect(html).toContain('<p class="price">$25</p>');
    expect(html).toContain('<p class="price">$7.50</p>');
    expect(html.match(/class="price"/g)).toHaveLength(2);
  });
  it("cleans a typed price without making one up", () => {
    expect(priceText("")).toBe("");
    expect(priceText("abc")).toBe("");
    expect(priceText(" 1,200 ")).toBe("$1,200");
    expect(priceText("$5.")).toBe("$5");
  });
});

describe("one self-contained document", () => {
  const full = sale({
    title: "Saturday sale", startDate: "2027-01-09", endDate: "2027-01-10", startTime: "08:00", endTime: "14:30",
    payments: ["Cash", "Venmo"], rainOrShine: true, noEarlyBirds: true, notes: "Lots of cables.\nTools in the back.",
  });
  const html = buildGaragePage(full, [item({ photo: PIXEL, price: "10" }), item({ title: "Speaker", photo: "https://example.com/a.jpg" }), item({ photo: "blob:http://localhost/x" })]);

  it("is one HTML document", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html.match(/<html[\s>]/g)).toHaveLength(1);
    expect(html.match(/<\/html>/g)).toHaveLength(1);
    expect(html.match(/<head>/g)).toHaveLength(1);
    expect(html.match(/<body>/g)).toHaveLength(1);
    expect(html.trimEnd().endsWith("</html>")).toBe(true);
  });
  it("has no scripts, no external URLs and nothing to fetch", () => {
    expect(html).not.toMatch(/<script|<link|<iframe|<object|<embed|<base|@import|url\(/i);
    expect(html).not.toMatch(/https?:|\/\/[a-z]|blob:|\bon[a-z]+=/i);
    for (const [, src] of html.matchAll(/\ssrc="([^"]*)"/g)) expect(src.startsWith("data:image/")).toBe(true);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).not.toMatch(/\shref=/);
  });
  it("keeps search engines away and the styles inline", () => {
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain("<style>");
    expect(html).toContain("default-src 'none'");
  });
  it("says what the seller filled in", () => {
    expect(html).toContain("Sat, Jan 9 – Sun, Jan 10 · 8 AM – 2:30 PM");
    expect(html).toContain("Rain or shine");
    expect(html).toContain("No early birds, please");
    expect(html).toContain("Payment: Cash, Venmo");
    expect(html).toContain("Lots of cables.<br>Tools in the back.");
  });
});

describe("default wording", () => {
  it("never says moving sale, or value or worth", () => {
    const html = buildGaragePage(emptySale(), []);
    expect(html).not.toMatch(/moving|value|worth/i);
    expect(html).toContain("Garage sale");
  });
});

describe("payment handles", () => {
  it("are found and left off the page", () => {
    const notes = "Pay @jane.doe or $JaneCash, see venmo.com/u/jane or https://example.com/pay. Email a@b.com, $20 each.";
    expect(findHandles(notes)).toEqual(["@jane.doe", "$JaneCash", "venmo.com/u/jane", "https://example.com/pay."]);
    const html = buildGaragePage(sale({ notes }), []);
    expect(html).not.toMatch(/@jane|JaneCash|venmo\.com|example\.com/);
    expect(html).toContain("a@b.com");
    expect(withoutHandles("Cash only @me")).toBe("Cash only");
    expect(withoutHandles("Pay @someone, cash preferred.")).toBe("Pay, cash preferred.");
  });
});

describe("dates and times", () => {
  it("reads the same in every time zone", () => {
    expect(dayText("2027-01-09")).toBe("Sat, Jan 9");
    expect(dayText("2027-02-30")).toBe("");
    expect(timeText("00:15")).toBe("12:15 AM");
    expect(timeText("12:00")).toBe("12 PM");
    expect(whenText({ startDate: "2027-01-09", endDate: "2027-01-09", startTime: "", endTime: "13:00" })).toBe("Sat, Jan 9 · Until 1 PM");
    expect(pageFileName({ startDate: "2027-01-09" })).toBe("garage-sale-2027-01-09.html");
    expect(pageFileName({ startDate: "" })).toBe("garage-sale.html");
  });
});

describe("items from photos and drafts", () => {
  const draft = (l: Partial<Listing>): Listing => ({ ...emptyListing(), ...l });
  it("groups photos by their listing draft, a photo without one on its own", () => {
    const listings: Record<string, Listing | undefined> = {
      a: draft({ category: "headphones", brand: "Sony", model: "WH-1000XM4" }),
      b: draft({ category: "headphones", brand: "Sony", model: "WH-1000XM4" }),
      c: undefined,
      d: draft({}),
    };
    const out = garageCandidates([{ key: "a" }, { key: "c" }, { key: "b" }, { key: "d" }], (p) => listings[p.key]);
    expect(out.map((c) => [c.key, c.photos.map((p) => p.key)])).toEqual([["item:sony-wh-1000xm4", ["a", "b"]], ["photo:c", ["c"]], ["photo:d", ["d"]]]);
  });
  it("takes a short title and description from the seller's answers only, never a file name", () => {
    const l = draft({ category: "headphones", brand: "Sony", model: "WH-1000XM4", condition: "used_good", tested: "yes", included: ["Case", "Cable"] });
    expect(draftTitle(l)).toBe("Sony WH-1000XM4 headphones with case");
    expect(draftDescription(l)).toBe("Used, good. Tested, works. With case and cable.");
    expect(draftTitle(undefined)).toBe("");
    expect(draftDescription(draft({ condition: "for_parts" }))).toBe("For parts / not working.");
  });
});
