import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

/**
 * Seller words (docs/seller-words.md): retired names must not come back in what sellers read. Scans string
 * literals and JSX text in frontend/src, with comments taken out. Code names (identifiers) aren't strings, so
 * they don't count; tests are left out. A new retired word goes here and in the doc together.
 */
const RETIRED: { word: RegExp; now: string; except?: string[] }[] = [
  { word: /\bKeep covered\b/, now: "Keep hidden" },
  { word: /\bRicher darks\b/, now: "Deeper blacks" },
  { word: /\bLook now\b/, now: "Show the text" },
  // Covered becomes hidden (UX, 2026-12-23). The collage's own strings join when Arshia's branch lands
  { word: /\bSerial numbers covered\b/, now: "Serial numbers hidden" },
  { word: /\bcovered automatically\b/, now: "We'll try to hide …" },
  { word: /\bWe'll cover the serial\b/, now: "We'll try to hide the serial number" },
  { word: /\bCovers there were removed\b/, now: "Parts you hid aren't hidden on the new photo" },
  { word: /\bShow what's covered\b/, now: "Show what's hidden?" },
  { word: /label="Background removed"/, now: "Remove background (the switch; status lines may say what happened)" },
  { word: / covered`/, now: "hidden (the editor's chip, textRead coveredLine)" },
  // The collage's copy is Arshia's to rename
  { word: /\bMake an eBay-safe copy\b/, now: "Fix for eBay and save", except: ["collage/SaveCollageSheet.tsx", "collage/CollageScreen.tsx"] },
];

const root = join(__dirname);
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

/** The file without comments, keeping strings (a "//" inside a string, like a URL, is not a comment). */
export function withoutComments(source: string): string {
  let out = "";
  for (let i = 0; i < source.length; ) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (source.startsWith("//", i)) {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end;
    } else if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

it("takes out comments, not strings", () => {
  expect(withoutComments('a = "http://x" // Look now\n/* Richer darks */ b')).toBe('a = "http://x" \n b');
});

it("no retired seller word is back in frontend/src", () => {
  const found: string[] = [];
  for (const path of files(root)) {
    const name = relative(root, path).replaceAll("\\", "/");
    const code = withoutComments(readFileSync(path, "utf8"));
    for (const { word, now, except } of RETIRED) {
      if (except?.includes(name)) continue;
      code.split("\n").forEach((line, i) => {
        if (word.test(line)) found.push(`${name}:${i + 1}: "${word.source.replaceAll("\\b", "")}" is now "${now}"`);
      });
    }
  }
  expect(found).toEqual([]);
});
