import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/**
 * Writes third-party-licenses.txt into the build: every npm package whose code ends up in the files sent to the
 * browser, with its own licence text, and the fonts. Then the server's models, libraries and fonts from the repository's
 * THIRD_PARTY_NOTICES.md, with their licence texts from LICENSES/. Made from the real bundle on every build, so it
 * never goes out of date.
 */
const FILE = "third-party-licenses.txt";
/** Packages that reach the build through CSS (fonts), which the bundle's module list doesn't name. */
const ALSO = ["@fontsource-variable/bricolage-grotesque", "@fontsource-variable/inter"];
const LICENCE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt))?$/i;
const RULE = "=".repeat(72);

interface Pkg {
  name: string;
  version: string;
  licence: string;
  text: string;
}

function packageRoot(id: string): string | undefined {
  const i = id.lastIndexOf("/node_modules/");
  if (i < 0) return undefined;
  const rest = id.slice(i + "/node_modules/".length).split("/");
  const name = rest[0].startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
  return id.slice(0, i) + "/node_modules/" + name;
}

/**
 * Some packages ship no licence file (qrcode-generator 2.0.4). Their text, from the package's own upstream
 * repository, is kept in LICENSES/npm/<name>.txt (a scope's "/" as "__"), and used only when the package has none.
 */
const KEPT = path.resolve(import.meta.dirname, "..", "LICENSES", "npm");
function keptText(name: string): string {
  try {
    return fs.readFileSync(path.join(KEPT, `${name.replace("/", "__")}.txt`), "utf8").trim();
  } catch {
    return "";
  }
}

function readPackage(root: string): Pkg | undefined {
  try {
    const json = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { name: string; version: string; license?: string | { type?: string } };
    const files = fs.readdirSync(root).filter((f) => LICENCE_FILE.test(f)).sort();
    const text = files.map((f) => fs.readFileSync(path.join(root, f), "utf8").trim()).join("\n\n") || keptText(json.name);
    const licence = typeof json.license === "string" ? json.license : json.license?.type ?? "see its text";
    return { name: json.name, version: json.version, licence, text };
  } catch {
    return undefined;
  }
}

export function licences(): Plugin {
  const here = import.meta.dirname;
  const repo = path.resolve(here, "..");
  return {
    name: "third-party-licences",
    apply: "build",
    generateBundle(_options, bundle) {
      const roots = new Set<string>();
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk") continue;
        for (const id of item.moduleIds) {
          const root = packageRoot(id.replace(/^\0/, "").split("?")[0]);
          if (root) roots.add(root);
        }
      }
      for (const name of ALSO) roots.add(path.join(here, "node_modules", name));
      const pkgs = [...roots].flatMap((r) => readPackage(r) ?? []).sort((a, b) => a.name.localeCompare(b.name));
      const missing = pkgs.filter((p) => !p.text).map((p) => p.name);
      if (missing.length > 0) this.error(`No licence text found for: ${missing.join(", ")}`);

      // Packages with the same text are listed together above it
      const byText = new Map<string, Pkg[]>();
      for (const p of pkgs) byText.set(p.text, [...(byText.get(p.text) ?? []), p]);

      const out: string[] = [
        "Third-party licences",
        "",
        "Product Photo Studio uses the works below. Each is used under the licence shown, and its licence text follows.",
        "",
        RULE,
        "PART 1. In this app (sent to your browser)",
        RULE,
        "",
        ...pkgs.map((p) => `- ${p.name} ${p.version}: ${p.licence}`),
        "- Inter (the font for text on photos): SIL Open Font License 1.1",
        "",
      ];
      for (const [text, group] of byText) {
        out.push(RULE, group.map((p) => `${p.name} ${p.version}`).join(", "), "-".repeat(72), text, "");
      }
      out.push(RULE, "Inter (fonts in this app and on the server)", "-".repeat(72), fs.readFileSync(path.join(here, "src/editor/fonts/OFL.txt"), "utf8").trim(), "");

      // The server's part, from the repository's own notices
      const notices = path.join(repo, "THIRD_PARTY_NOTICES.md");
      if (fs.existsSync(notices)) {
        const md = fs.readFileSync(notices, "utf8");
        const end = md.indexOf("## JavaScript libraries");
        const start = md.indexOf("## AI models");
        out.push(RULE, "PART 2. On the server (models, libraries and fonts)", RULE, "", (start >= 0 ? md.slice(start, end > start ? end : undefined) : md).trim(), "");
        const dir = path.join(repo, "LICENSES");
        // Files only: LICENSES/npm holds the texts of browser packages that ship none, already in part 1
        const isFile = (f: string) => fs.statSync(path.join(dir, f)).isFile();
        for (const f of fs.readdirSync(dir).filter((f) => isFile(f) && f !== "frontend-libraries.txt" && !f.startsWith("OFL-1.1-Inter")).sort()) {
          out.push(RULE, `LICENSES/${f}`, "-".repeat(72), fs.readFileSync(path.join(dir, f), "utf8").trim(), "");
        }
      }
      this.emitFile({ type: "asset", fileName: FILE, source: out.join("\n") });
    },
  };
}
