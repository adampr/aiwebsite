// The site serves its own web fonts (2026-12-17, ARCHITECTURE.md §4 "Fonts"). Until then the root layout linked
// Google's font stylesheet. Cloudflare's "Cloudflare Fonts" feature rewrote that link at the edge, and React then
// threw a hydration error (#418) on every page. This script pins the change.
// Run: npm run test:ownfonts (tsx, no network, no DB, no key, no server).
//
//   1. No file under src/ names a Google font host, comments included.
//   2. The root layout imports ./fonts.css before ./globals.css.
//   3. fonts.css declares exactly the 13 faces below. Each rule names one family, one style and ONE weight (a range
//      would change how a weight outside the list renders), with font-display: swap.
//   4. Each face keeps the character subsets it had: one rule per subset, in the order below, each with that
//      subset's unicode-range. Where two rules of a face cover one character, the later rule wins, so order counts.
//   5. Each rule's file is a WOFF2 file inside the Fontsource package of its family under node_modules, that package
//      is a devDependency, and the package's metadata names the same family.
import assert from "node:assert";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { summaryGuard } from "./lib/summary-guard";

// The repository this script belongs to (a mutation run copies the script and a changed file elsewhere).
const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

// The 13 faces the site uses: family, style, weight.
const FACES: ReadonlyArray<readonly [string, "normal" | "italic", number]> = [
  ["Archivo", "normal", 500],
  ["Archivo", "normal", 600],
  ["Archivo", "normal", 700],
  ["JetBrains Mono", "normal", 400],
  ["JetBrains Mono", "normal", 500],
  ["Julius Sans One", "normal", 400],
  ["Manrope", "normal", 300],
  ["Manrope", "normal", 400],
  ["Manrope", "normal", 500],
  ["Manrope", "normal", 600],
  ["Source Serif 4", "italic", 400],
  ["Source Serif 4", "normal", 400],
  ["Source Serif 4", "normal", 600],
];
// The subsets of each family, in rule order.
const ALL6 = ["cyrillic-ext", "cyrillic", "greek", "vietnamese", "latin-ext", "latin"];
const SUBSETS: Record<string, string[]> = {
  Archivo: ["vietnamese", "latin-ext", "latin"],
  "JetBrains Mono": ALL6,
  "Julius Sans One": ["latin-ext", "latin"],
  Manrope: ALL6,
  "Source Serif 4": ALL6,
};
// Each subset's unicode-range, as the stylesheet the site loaded until 2026-12-17 declared it.
const RANGES: Record<string, string> = {
  "cyrillic-ext": "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F",
  cyrillic: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116",
  greek: "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF",
  vietnamese:
    "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB",
  "latin-ext":
    "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF",
  latin:
    "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD",
};
const FONT_HOST = /fonts\.(googleapis|gstatic)\b/i;

let passed = 0;
async function ok(name: string, fn: () => void | Promise<void>) {
  guard.step(name);
  await fn();
  passed++;
  console.log(`  ok   ${name}`);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

type Rule = { family: string; style: string; weight: string; display: string; range: string; src: string };
function parseFontFaces(css: string): Rule[] {
  const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  for (const m of body.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const get = (k: string) => (m[1].match(new RegExp(`(?:^|[;{\\s])${k}\\s*:\\s*([^;]+);`)) ?? [])[1]?.trim() ?? "";
    rules.push({
      family: get("font-family").replace(/^["']|["']$/g, ""),
      style: get("font-style"),
      weight: get("font-weight"),
      display: get("font-display"),
      range: get("unicode-range").replace(/\s+/g, " "),
      src: get("src"),
    });
  }
  return rules;
}

async function main() {
  const fontsCss = path.join(ROOT, "src/app/fonts.css");

  await ok("no file under src/ names a Google font host (fonts.googleapis, fonts.gstatic)", () => {
    const hits = walk(path.join(ROOT, "src"))
      .filter((f) => FONT_HOST.test(readFileSync(f, "utf8")))
      .map((f) => path.relative(ROOT, f));
    assert.deepEqual(hits, [], `these files name a Google font host: ${hits.join(", ")}`);
  });

  await ok("the root layout imports ./fonts.css, before ./globals.css", () => {
    const layout = read("src/app/layout.tsx");
    const fonts = layout.indexOf('import "./fonts.css";');
    const globals = layout.indexOf('import "./globals.css";');
    assert.ok(fonts >= 0, 'src/app/layout.tsx has no import "./fonts.css";');
    assert.ok(globals > fonts, "./fonts.css must be imported before ./globals.css");
  });

  const rules = parseFontFaces(readFileSync(fontsCss, "utf8"));

  await ok("fonts.css declares exactly the 13 faces, one weight per rule, font-display: swap", () => {
    for (const r of rules) {
      assert.match(r.weight, /^\d+$/, `${r.family} ${r.style}: font-weight "${r.weight}" is not one weight`);
      assert.equal(r.display, "swap", `${r.family} ${r.style} ${r.weight}: font-display "${r.display}"`);
    }
    const declared = [...new Set(rules.map((r) => `${r.family}|${r.style}|${r.weight}`))].sort();
    const expected = FACES.map(([f, s, w]) => `${f}|${s}|${w}`).sort();
    assert.deepEqual(declared, expected);
  });

  await ok("each face keeps its subsets, in order, each with its unicode-range", () => {
    for (const [family, style, weight] of FACES) {
      const mine = rules.filter((r) => r.family === family && r.style === style && r.weight === String(weight));
      const subsets = mine.map((r) => (r.src.match(/-(cyrillic-ext|cyrillic|greek|vietnamese|latin-ext|latin)-/) ?? [])[1]);
      assert.deepEqual(subsets, SUBSETS[family], `${family} ${style} ${weight}: subsets`);
      for (const [i, r] of mine.entries()) {
        assert.equal(r.range, RANGES[subsets[i]!], `${family} ${style} ${weight} ${subsets[i]}: unicode-range`);
      }
    }
    assert.equal(rules.length, FACES.reduce((n, [f]) => n + SUBSETS[f]!.length, 0), "rule count");
  });

  await ok("each rule's file is a WOFF2 file in its family's Fontsource package (a devDependency)", () => {
    const pkg = JSON.parse(read("package.json"));
    for (const r of rules) {
      const urls = [...r.src.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]!);
      assert.equal(urls.length, 1, `${r.family} ${r.style} ${r.weight}: one file per rule (${r.src})`);
      assert.match(r.src, /format\(["']woff2["']\)$/, `${r.family} ${r.style} ${r.weight}: format("woff2")`);
      const file = path.resolve(path.dirname(fontsCss), urls[0]!);
      const rel = path.relative(path.join(ROOT, "node_modules"), file).split(path.sep);
      assert.ok(rel[0] === "@fontsource" || rel[0] === "@fontsource-variable", `${urls[0]}: not in a Fontsource package`);
      assert.equal(rel[2], "files", `${urls[0]}: not in the package's files/ folder`);
      const name = `${rel[0]}/${rel[1]}`;
      assert.ok(pkg.devDependencies?.[name], `${name} is not in devDependencies`);
      const id = rel[1]!;
      assert.match(
        rel[3]!,
        new RegExp(`^${id}-[a-z-]+-(wght|${r.weight})-${r.style}\\.woff2$`),
        `${urls[0]}: file name does not match ${r.family} ${r.style} ${r.weight}`,
      );
      assert.ok(existsSync(file), `${urls[0]}: missing (run npm ci)`);
      assert.ok(statSync(file).size > 0, `${urls[0]}: empty`);
      assert.equal(readFileSync(file).subarray(0, 4).toString("latin1"), "wOF2", `${urls[0]}: not a WOFF2 file`);
      const meta = JSON.parse(readFileSync(path.join(ROOT, "node_modules", name, "metadata.json"), "utf8"));
      assert.equal(meta.family, r.family, `${name}: its metadata names "${meta.family}"`);
    }
  });

  guard.reached();
  console.log(`\nown-fonts: ${passed} passed (${rules.length} @font-face rules, ${FACES.length} faces)`);
}

// This script cannot exit 0 without reaching its summary (scripts/lib/summary-guard.ts).
const guard = summaryGuard("own-fonts-tests");
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
