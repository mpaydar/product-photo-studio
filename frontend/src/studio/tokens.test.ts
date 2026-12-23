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

/** WCAG contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const [low, high] = [a, b].map((hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  }).sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** Text on its own background under 4.5:1, among classes written together: a string, or a template with each of its choices. */
function faint(source: string, colours: Map<string, string>): string[] {
  // The last plain text-… or bg-… that is a colour, not text-sm or hover:bg-…. A background from /50 up counts as solid
  const colour = (kind: "text" | "bg", classes: string) => classes.split(/\s+/).flatMap((c) => {
    const name = c.replace(/!$/, "").replace(/\/([5-9]\d)$/, kind === "bg" ? "" : "$&");
    return name.startsWith(`${kind}-`) && colours.has(name.slice(kind.length + 1)) ? [name] : [];
  }).at(-1);
  const templates = [...source.matchAll(/`((?:[^`$]|\$(?!\{)|\$\{[^`{}]*\})*)`/g)].flatMap(([, t]) => {
    const around = t.replace(/\$\{[^}]*\}/g, " ");
    return [around, ...[...t.matchAll(/\$\{([^}]*)\}/g)].flatMap(([, code]) => [...code.matchAll(/"([^"]*)"/g)].map(([, choice]) => `${around} ${choice}`))];
  });
  const strings = [...source.matchAll(/"([^"\n]*)"/g)].map(([, s]) => s);
  return [...new Set([...strings, ...templates].flatMap((classes) => {
    const text = colour("text", classes), bg = colour("bg", classes);
    return text && bg && contrast(colours.get(text.slice(5))!, colours.get(bg.slice(3))!) < 4.5 ? [`${text} on ${bg}`] : [];
  }))];
}

const COLOURS = new Map([["white", "#ffffff"], ["black", "#000000"],
  ...[...readFileSync(join(__dirname, "../index.css"), "utf8").matchAll(/--color-([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map(([, name, hex]) => [name, hex] as [string, string])]);

it("finds faint text, also in one choice of a template", () => {
  expect(COLOURS.get("ink")).toBeDefined();
  expect(faint('<p className="rounded-full bg-ink text-white text-sm">', COLOURS)).toEqual(["text-white on bg-ink"]);
  expect(faint('<p className="bg-ink/80 text-white">', COLOURS)).toEqual(["text-white on bg-ink"]);
  expect(faint('<p className={`text-muted ${on ? "bg-accent" : "bg-raised"}`}>', COLOURS)).toEqual(["text-muted on bg-accent"]);
  expect(faint('<p className={`bg-toast text-ink ${on ? "bg-accent text-accent-ink" : "hover:bg-ink"}`}>', COLOURS)).toEqual([]);
});

it("never writes text on a background it can't be read on (WCAG AA, 4.5:1)", () => {
  const root = join(__dirname, "..");
  const found = [...FOLDERS, "items"].flatMap((f) => files(join(root, f))).flatMap((path) =>
    faint(readFileSync(path, "utf8"), COLOURS).map((pair) => `${path.slice(root.length + 1)}: ${pair}`));
  expect(found).toEqual([]);
});
