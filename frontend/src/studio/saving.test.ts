import { expect, it } from "vitest";
import { edit, newEditState, newText } from "../editor/editState";
import { fileName, saveCheck, SIZES, withSize } from "./saving";

const photo = { width: 3000, height: 2000 };
const file = { bytes: 400_000, format: "jpg" as const, reduced: false };
const white = edit(newEditState(1), { background: { kind: "color", color: "#ffffff" } });
const ebay = edit(white, withSize(white, SIZES[0].output));
const check = (state = ebay, size = photo, changes = {}, removing = false) => saveCheck(state, size, { ...file, ...changes }, removing)?.text;

it("mentions the most important thing about the file", () => {
  expect(check()).toBe("Good for eBay.");
  expect(check(white)).toBeUndefined();
  const texted = edit(ebay, { texts: [newText("Sale")] });
  // Said by the rule note instead, never "Good for eBay."
  expect(check(texted)).toBeUndefined();
  expect(check(texted, photo, {}, true)).toContain("still being removed");
  expect(check(ebay, { width: 400, height: 300 })).toContain("blurry");
  expect(check(ebay, photo, { bytes: 13e6, format: "png" })).toContain("12 MB");
  expect(check(white, photo, { reduced: true })).toContain("Made smaller");
  expect(check(newEditState(1))).toContain("become white");
  expect(check(newEditState(1), photo, { format: "png" })).toBeUndefined();
});

it("names files after the photo and size, without awkward characters", () => {
  expect(fileName("dell laptop.JPG", ebay, "jpg")).toBe("dell-laptop-ebay.jpg");
  expect(fileName("a & b #2/3.jpeg", white, "png")).toBe("a-b-2-3-edited.png");
  expect(fileName(".jpg", white, "jpg")).toBe("photo-edited.jpg");
});

it("centers a cutout in a new size, but shows an original whole", () => {
  expect(ebay.subject).toEqual({ mode: "fit", padding: 0.05 });
  expect(withSize(newEditState(), SIZES[0].output).subject).toEqual({ mode: "manual", x: 0.5, y: 0.5, scale: 1 });
});

it("names the eBay-safe copy the same way everywhere", async () => {
  const { safeName } = await import("./saving");
  expect(safeName("laptop-ebay.jpg")).toBe("laptop-ebay-safe.jpg");
  expect(safeName("laptop-square.png")).toBe("laptop-square-ebay-safe.png");
});
