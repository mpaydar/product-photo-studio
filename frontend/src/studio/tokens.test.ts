import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** The app's folders; the old pages and components are left as they were. */
const FOLDERS = ["studio", "collage", "listing", "editor", "lib"];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".tsx") ? [path] : [];
  });
}

it("uses the theme's colour names in components, never colours of their own (Spotlight §1)", () => {
  const root = join(__dirname, "..");
  const found = FOLDERS.flatMap((f) => files(join(root, f))).flatMap((path) =>
    readFileSync(path, "utf8").split("\n").flatMap((line, i) =>
      // An arbitrary colour in a class: bg-[#fff], text-[rgb(…)]. Colours drawn on a canvas are data, not styles
      /\b[a-z-]+-\[(#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\()/.test(line) ? [`${path.slice(root.length + 1)}:${i + 1}`] : []));
  expect(found).toEqual([]);
});
