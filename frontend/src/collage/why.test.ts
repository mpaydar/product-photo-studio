import { expect, it } from "vitest";
import { whyLine, type Rule } from "./rules";

const rule = (more: Partial<Rule>): Rule => ({
  id: "x", marketplace: "ebay", source: "official", name: "eBay picture policy", rule: "no added text", quote: null,
  applies_to: ["text"], url: "https://www.ebay.com/help", checked: "2026-12-22", ...more,
});

it("shows an official rule's why as it is", () => {
  expect(whyLine(rule({ why: "Put labels in the title instead." }))).toEqual({ text: "Put labels in the title instead." });
});

it("labels a report's line as a seller tip", () => {
  expect(whyLine(rule({ source: "reported", marketplace: "facebook", why: "Keep contact inside Messenger." })))
    .toEqual({ label: "Seller tip, not a Facebook rule:", text: "Keep contact inside Messenger." });
});

it("shows nothing without a checked line", () => {
  expect(whyLine(rule({}))).toBeUndefined();
  expect(whyLine(rule({ why: "  " }))).toBeUndefined();
  expect(whyLine(rule({ source: "reported", marketplace: "amazon" }))).toBeUndefined();
});
