import { expect, it } from "vitest";
import { readPictureState } from "./pictureState";
import { brokenRules, ruleLine, ruleLink, safeCopy, safeCopyNote, saveSize, type RulesList } from "./rules";

// The rules list as the server serves it (backend/rules/marketplaces.json)
const list = {"rules": [{"id": "ebay-added-text", "marketplace": "ebay", "source": "official", "name": "eBay picture policy", "rule": "no added text", "quote": "added text, artwork or marketing material", "applies_to": ["label", "text"], "url": "https://www.ebay.com/help/policies/listing-policies/picture-policy?id=4370", "checked": "2026-12-21", "verified": true}, {"id": "ebay-borders", "marketplace": "ebay", "source": "official", "name": "eBay picture policy", "rule": "no added borders", "quote": "added borders", "applies_to": ["frame"], "url": "https://www.ebay.com/help/policies/listing-policies/picture-policy?id=4370", "checked": "2026-12-21", "verified": true}, {"id": "ebay-contact", "marketplace": "ebay", "source": "official", "name": "eBay images and text policy", "rule": "no contact details in pictures", "quote": "including any contact information, web links, URLs or calls to action", "applies_to": ["contact"], "url": "https://www.ebay.com/help/policies/listing-policies/images-text-policy?id=4240", "checked": "2026-12-21", "verified": true, "matches": ["phone", "email", "web"]}, {"id": "ebay-personal-details", "marketplace": "ebay", "source": "official", "name": "eBay images and text policy", "rule": "no personal information in pictures", "quote": "personally identifiable information", "applies_to": ["screenshot"], "url": "https://www.ebay.com/help/policies/listing-policies/images-text-policy?id=4240", "checked": "2026-12-21", "verified": true}, {"id": "facebook-contact-reported", "marketplace": "facebook", "source": "reported", "name": "Reported by a seller guide", "rule": "Facebook may reject listings with phone numbers, links or text overlays in the photo. Facebook has published no such rule", "quote": "Avoid text overlays, phone numbers or links in the photos and the description.", "applies_to": ["contact"], "url": "https://www.awarexone.com/research/facebook-marketplace-listing-rejected", "checked": "2026-12-21", "verified": true, "matches": ["phone", "web"]}, {"id": "poshmark-contact", "marketplace": "poshmark", "source": "official", "name": "Poshmark Community Guidelines", "rule": "no contact information or other personal details in public spaces", "quote": "contact information such as your email address and phone number, or other personal details", "applies_to": ["contact"], "matches": ["phone", "email"], "url": "https://poshmark.com/community_guidelines", "checked": "2026-12-21", "verified": true}, {"id": "poshmark-off-platform", "marketplace": "poshmark", "source": "official", "name": "Poshmark Community Guidelines", "rule": "no links to places off Poshmark", "quote": "You may not post or otherwise promote a URL, image, or other off-platform location", "applies_to": ["contact"], "matches": ["web"], "url": "https://poshmark.com/community_guidelines", "checked": "2026-12-21", "verified": true}, {"id": "amazon-main-text-reported", "marketplace": "amazon", "source": "reported", "name": "Amazon forum post", "rule": "the main image has no text, logos, borders or watermarks", "quote": "No text, logos, borders, or watermarks on the image", "applies_to": ["label", "text", "frame"], "url": "https://sellercentral.amazon.com/seller-forums/discussions/t/fc0d6da0-e714-410f-829b-8cf99807de5b", "checked": "2026-12-21", "verified": true}], "patterns": {"phone": "(?<![\\w.-])(?:(?:\\+?1[ .-]?)?(?:\\(\\d{3}\\)\\s?|\\d{3}[ .-]))?\\d{3}[ .-]\\d{4}(?![\\w.-])", "email": "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}", "web": "(?:https?://|www\\.)\\S+|\\b[A-Za-z0-9-]+\\.(?:com|net|org|co|us|io|shop|store)\\b", "price": "[$\u20ac\u00a3]\\s?\\d|\\d\\s?(?:USD|dollars?)\\b"}} as unknown as RulesList;

const label = (text: string) => ({ text, lines: [text], corner: "below", box: { x: 0.1, y: 0.8, width: 0.3, height: 0.08 }, size: 0.04 });
const layer = (id: string, extra: object = {}) => ({ id, photo: { imageId: id }, frame: { x: 0, y: 0, width: 0.5, height: 1 }, ...extra });
const collage = (layers: object[]) => readPictureState({ version: 1, kind: "layout", output: { width: 1200, height: 1200 }, background: { kind: "color", color: "#ffffff" }, layers });

it("counts labels once per rule, and names the rule as eBay does", () => {
  const p = collage([layer("a", { label: label("Charger included") }), layer("b", { label: label("Like new") })]);
  const broken = brokenRules(p, list, "ebay");
  expect(broken.map((b) => b.rule.id)).toEqual(["ebay-added-text"]);
  expect(`${ruleLine(broken[0])} ${broken[0].what}`).toBe("eBay picture policy: no added text. 2 labels would break it.");
  expect(ruleLink(broken[0].rule)).toBe("Read the rule on ebay.com");
});

it("finds a phone number but never a model number or screen size", () => {
  expect(brokenRules(collage([layer("a", { label: label("Call 555-123-4567") })]), list, "ebay").map((b) => [b.rule.id, b.what])).toContainEqual(["ebay-contact", "This label has a phone number."]);
  expect(brokenRules(collage([layer("a", { label: label("A1419 2560x1440") })]), list, "ebay").map((b) => b.rule.id)).toEqual(["ebay-added-text"]);
});

it("gives Facebook only the sellers' report, and other sizes nothing", () => {
  const p = collage([layer("a", { label: label("Text me 555-123-4567") })]);
  const fb = brokenRules(p, list, "facebook");
  expect(fb.map((b) => b.rule.source)).toEqual(["reported"]);
  expect(ruleLink(fb[0].rule)).toBe("Where this comes from");
  expect(brokenRules(p, list, "other")).toEqual([]);
  expect(brokenRules(collage([layer("a")]), list, "ebay")).toEqual([]);
});

it("counts a coloured panel behind a cutout as a frame, but not gaps in the background colour", () => {
  const cut = (color: string) => ({ edit: { version: 1, source: { removeBackground: true, cutoutRevision: 1 }, background: { kind: "color", color } } });
  const p = collage([layer("a", cut("#ff0000")), layer("b", cut("#ffffff"))]);
  expect(brokenRules(p, list, "ebay").map((b) => [b.rule.id, b.what])).toEqual([["ebay-borders", "This frame would break it."]]);
  const safe = safeCopy(p);
  expect(brokenRules(safe, list, "ebay")).toEqual([]);
  expect(safe.layers[1].edit.background).toEqual({ kind: "color", color: "#ffffff" });
});

it("makes the safe copy without labels, and says what to mention", () => {
  const p = collage([layer("a", { label: label("Small scratch on lid") }), layer("b")]);
  const safe = safeCopy(p);
  expect(safe.layers.every((l) => l.label === null)).toBe(true);
  expect(p.layers[0].label).not.toBeNull();
  expect(safeCopyNote(p)).toBe('Saved a copy without labels and frames. Mention "Small scratch on lid" in your description; the label isn\'t in this copy. Text that is part of the photo stays.');
});

it("uses the spec's sizes", () => {
  expect(saveSize({ width: 1, height: 1 }, "facebook")).toEqual({ width: 1200, height: 1200 });
  expect(saveSize({ width: 1, height: 1 }, "ebay")).toEqual({ width: 1600, height: 1600 });
  expect(saveSize({ width: 3, height: 4 }, "facebook")).toEqual({ width: 1200, height: 1600 });
  expect(saveSize({ width: 4, height: 3 }, "ebay")).toEqual({ width: 1600, height: 1200 });
});
