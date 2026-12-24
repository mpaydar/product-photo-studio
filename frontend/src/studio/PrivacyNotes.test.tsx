import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CoveredChip, LabelNote } from "./PrivacyNotes";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

it("a serial cover: Show asks first, with Keep hidden and Show it anyway (the approved names)", () => {
  const chip = text(renderToStaticMarkup(<CoveredChip text="Serial covered" onShow={() => {}} />));
  expect(chip).toContain("Serial covered");
  expect(chip).toContain("Show");
  const asking = text(renderToStaticMarkup(<CoveredChip text="Serial covered" onShow={() => {}} startAsking />));
  expect(asking).toContain("Keep hidden");
  expect(asking).toContain("Show it anyway");
    expect(asking).not.toContain("Keep covered");
});

it("the label note: Show the text, not Look now", () => {
  const note = text(renderToStaticMarkup(<LabelNote onLook={() => {}} onDone={() => {}} />));
  expect(note).toContain("Show the text");
  expect(note).not.toContain("Look now");
});
