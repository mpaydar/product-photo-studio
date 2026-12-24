import { expect, it, vi } from "vitest";

// The store listens to the window and keeps things in storage
vi.stubGlobal("window", { addEventListener: () => {} });
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { useListings } = await import("./listings");
const { emptyListing } = await import("./listing");
const { cardWithWords, guessToAsk, keepWords, leftCard, waitingWords, watchWords } = await import("./typed");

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

it("the guess is asked about only when the seller hasn't said, or begun to type, what it is", () => {
  expect(guessToAsk("g", "laptop", emptyListing())).toBe("laptop");
  expect(guessToAsk("g", "other", emptyListing())).toBeNull();
  expect(guessToAsk("g", "laptop", { ...emptyListing(), category: "phone" })).toBeNull();
  keepWords("g", "category_other", " ");
  expect(guessToAsk("g", "laptop", emptyListing())).toBe("laptop");
  keepWords("g", "category_other", "Retro radio");
  expect(guessToAsk("g", "laptop", emptyListing())).toBeNull();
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

it("a card that's open is told when another tab's answer lets its half-typed words go", async () => {
  keepWords("h", "category_other", "Radio ol");
  const seen: (string | undefined)[] = [];
  const stop = watchWords(() => seen.push(waitingWords("h", "category_other")));
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ...emptyListing(), revision: 2, category: "other", category_other: "Desk radio" })));
  await useListings.getState().load("h", "id");
  stop();
  expect(seen).toEqual([undefined]);
  expect(useListings.getState().entries.h.listing.category_other).toBe("Desk radio");
});

it("loading the listing keeps words typed over an answer that didn't change, and drops them when it did", async () => {
  const { answer, load } = useListings.getState();
  answer("e", undefined, { brand: "Dell", model: "XPS 13" }); // Not sent yet: no upload
  keepWords("e", "brand", "Dell Inc");
  keepWords("e", "model", "XPS 13 93");
  // The server knows nothing of them yet, which isn't a change either
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ...emptyListing(), revision: 0 })));
  await load("e", "id");
  expect(waitingWords("e", "brand")).toBe("Dell Inc");
  // Sent since; in another tab the model changed, the brand didn't
  useListings.setState((s) => ({ entries: { ...s.entries, e: { ...s.entries.e, unsent: {} } } }));
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ...emptyListing(), revision: 4, brand: "Dell", model: "XPS 15" })));
  await load("e", "id");
  expect(useListings.getState().entries.e.listing.model).toBe("XPS 15");
  expect(waitingWords("e", "brand")).toBe("Dell Inc");
  expect(waitingWords("e", "model")).toBeUndefined();
});
