import { expect, it } from "vitest";
import { edit, newEditState, newText } from "../editor/editState";
import { ebayFixLine, fileName, fileState, saveCheck, SIZES, withSize } from "./saving";

it("names what Fix for eBay and save fixes", () => {
  expect(ebayFixLine(["no added text"], ["Like new"])).toBe("Not allowed on eBay: added text. The copy leaves out “Like new”.");
  expect(ebayFixLine(["no added text", "no contact details in pictures"], ["Like new", " Call 555 "])).toBe("Not allowed on eBay: added text, contact details in pictures. The copy leaves out “Like new” and “Call 555”.");
  expect(ebayFixLine(["no added text", "no added text"], ["a", "b", "c", "d"])).toBe("Not allowed on eBay: added text. The copy leaves out “a”, “b” and 2 more.");
  expect(ebayFixLine([], [""])).toBe("Not allowed on eBay: added text.");
  expect(ebayFixLine(["no added text"], ["x".repeat(40)])).toContain(`“${"x".repeat(29)}…”`);
});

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

it("saves a transparent PNG without the background and shadow, keeping what was done to the item", () => {
  const cut = edit(newEditState(1), {
    source: { removeBackground: true, originalRevision: null, cutoutRevision: 2 },
    background: { kind: "color", color: "#ffffff" },
    shadow: { kind: "floor", opacity: 0.4, blur: 0.04, offset: 0.01 } as never,
    crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
    texts: [newText("Works great")],
    covers: [{ x: 0.4, y: 0.6, width: 0.2, height: 0.05, color: "#14161a" }],
  });
  const png = fileState(cut, "png");
  expect(png.background).toEqual({ kind: "transparent" });
  expect(png.shadow).toBeNull();
  expect(png.crop).toEqual(cut.crop);
  expect(png.texts).toEqual(cut.texts);
  // A serial cover sits on the item, not the background
  expect(png.covers).toEqual(cut.covers);
  expect(fileState(cut, "jpg")).toBe(cut);
  // With its real background there is nothing to leave out
  const whole = edit(cut, { source: { ...cut.source, removeBackground: false } });
  expect(fileState(whole, "png")).toBe(whole);
});
