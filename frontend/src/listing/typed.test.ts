import { expect, it, vi } from "vitest";

// The store listens to the window and keeps things in storage
vi.stubGlobal("window", { addEventListener: () => {} });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { useListings } = await import("./listings");
const { emptyListing } = await import("./listing");
const { cardWithWords, keepWords, leftCard, waitingWords } = await import("./typed");

it("an answer from anywhere, such as the draft, replaces the words waiting for that field only", () => {
  keepWords("a", "brand", "Framew");
  keepWords("a", "issue_note", "battery la");
  keepWords("b", "brand", "Dell");
  useListings.getState().answer("a", undefined, { brand: "Framework" });
  expect(waitingWords("a", "brand")).toBeUndefined();
  expect(waitingWords("a", "issue_note")).toBe("battery la");
  expect(waitingWords("b", "brand")).toBe("Dell");
});

it("the questions come back on the card with waiting words, until the seller goes on from it", () => {
  expect(cardWithWords("d")).toBeUndefined();
  keepWords("d", "issue_note", "battery la");
  expect(cardWithWords("d")).toBe("tested");
  leftCard("d", "brand");
  expect(cardWithWords("d")).toBe("tested");
  leftCard("d", "tested");
  expect(cardWithWords("d")).toBeUndefined();
  keepWords("d", "model", " ");
  expect(cardWithWords("d")).toBeUndefined();
});

it("an answer from another tab does too, and an unanswered field on the server doesn't", async () => {
  keepWords("c", "model", "T48");
  keepWords("c", "category_other", "Lamp");
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ...emptyListing(), revision: 3, model: "ThinkPad T480" })));
  await useListings.getState().load("c", "id");
  expect(useListings.getState().entries.c.listing.model).toBe("ThinkPad T480");
  expect(waitingWords("c", "model")).toBeUndefined();
  expect(waitingWords("c", "category_other")).toBe("Lamp");
});
