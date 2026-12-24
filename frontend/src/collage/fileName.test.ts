import { describe, expect, it } from "vitest";
import { collageFileName } from "./fileName";

describe("collage file names", () => {
  it("are named by the first photo and where they go, as photos are, so one never takes another's place", () => {
    expect(collageFileName("Dell laptop.JPG", "ebay", "jpg", false)).toBe("collage-Dell-laptop-ebay.jpg");
    expect(collageFileName("headphones.png", "facebook", "png", false)).toBe("collage-headphones-facebook.png");
    expect(collageFileName("watch.jpg", "1200x1600", "jpg", false)).toBe("collage-watch-1200x1600.jpg");
  });
  it("say eBay-safe for the safe copy, and count a second collage led by the same photo", () => {
    expect(collageFileName("laptop.jpg", "ebay", "jpg", true)).toBe("collage-laptop-ebay-safe.jpg");
    expect(collageFileName("laptop.jpg", "facebook", "jpg", true)).toBe("collage-laptop-facebook-ebay-safe.jpg");
    expect(collageFileName("laptop.jpg", "ebay", "jpg", false, 2)).toBe("collage-laptop-2-ebay.jpg");
    expect(collageFileName("", "ebay", "jpg", false)).toBe("collage-photo-ebay.jpg");
  });
});
