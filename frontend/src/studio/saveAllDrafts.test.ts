import { describe, expect, it, vi } from "vitest";
import type { Listing } from "../listing/listing";
import { findDrafts, phoneExtraNote } from "./saveAll";
import { howToFolderStep } from "./EbayHowTo";

const draft = (l: Partial<Listing>) => l as Listing;

describe("Include listing text: drafts on the server count too", () => {
  it("a draft only on the server (after a reload, or from another device) is found", async () => {
    const fetchDraft = vi.fn(async (id: string) => (id === "img2" ? draft({ brand: "Dell", model: "Latitude E6430" }) : draft({})));
    const found = await findDrafts([{ key: "a", imageId: "img1" }, { key: "b", imageId: "img2" }], () => undefined, fetchDraft);
    expect([...found]).toEqual(["b"]);
  });
  it("a draft kept here isn't asked for again; a photo still uploading isn't asked", async () => {
    const fetchDraft = vi.fn(async () => draft({}));
    const found = await findDrafts([{ key: "a", imageId: "img1" }, { key: "c" }], (p) => (p.key === "a" ? draft({ category: "laptop" }) : undefined), fetchDraft);
    expect([...found]).toEqual(["a"]);
    expect(fetchDraft).not.toHaveBeenCalled();
  });
  it("a server error is no draft, not a failure", async () => {
    const found = await findDrafts([{ key: "a", imageId: "img1" }], () => undefined, async () => { throw new Error("offline"); });
    expect(found.size).toBe(0);
  });
});

describe("the phone says what stayed in the app", () => {
  it("one line per item past Facebook's 7", () => {
    const item = (label: string, extra: number) => ({ label, extra: Array.from({ length: extra }) });
    expect(phoneExtraNote({ items: [item("Dell Latitude E6430", 1)] }, "facebook")).toBe("Facebook takes 7 photos per item.\n1 more of Dell Latitude E6430 stays in the app.");
    expect(phoneExtraNote({ items: [item("Dell Latitude E6430", 3), item("Apple Watch", 0), item("Sony WH-1000XM4", 2)] }, "facebook"))
      .toBe("Facebook takes 7 photos per item.\n3 more of Dell Latitude E6430 stay in the app.\n2 more of Sony WH-1000XM4 stay in the app.");
    expect(phoneExtraNote({ items: [item("Dell Latitude E6430", 0)] }, "facebook")).toBeUndefined();
  });
});

describe("the eBay how-to names the seller's own folder", () => {
  it("their first folder, or none", () => {
    expect(howToFolderStep("01-dell-latitude-e6430")).toBe("Open the item's folder, for example 01-dell-latitude-e6430.");
    expect(howToFolderStep(undefined)).toBe("Open the item's folder.");
  });
});
