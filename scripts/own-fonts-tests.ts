// The site serves its own web fonts (2026-12-17, ARCHITECTURE.md §4 "Fonts"). Until then the root layout linked
// Google's font stylesheet. Cloudflare's "Cloudflare Fonts" feature rewrote that link at the edge, and React then
// threw a hydration error (#418) on every page. This script pins the change.
// Run: npm run test:ownfonts (tsx, no network, no DB, no key, no server).
//
//   1. No file under src/ names a Google font host, comments included.
//   2. The root layout imports ./fonts.css before ./globals.css. The TypeScript parser reads the real import
//      statements, so an import inside a comment does not count. A type-only import (import type {} from
//      "./fonts.css") does not count either: the compiler removes it.
//   3. No file under src/ imports a Fontsource package: no JS or TS import, require() or import() with a plain
//      string, and no CSS @import (in any letter case). Such an import loads the package's own stylesheet
//      (index.css, 400.css, wght.css ...), whose rules differ from fonts.css (a weight range, an older latin-ext
//      range).
//   4. No CSS file under src/ other than fonts.css declares an @font-face rule (in any letter case) for one of the
//      five families. The one exception is the Archivo 700 supplement in globals.css. It must exist exactly once.
//      It holds the same six properties as a fonts.css rule, each once, with the values of SUPPLEMENT below: its
//      file must be /brand/fonts/Archivo-Bold.ttf, and its unicode-range must hold exactly the code points of
//      SUPPLEMENT_RANGE.
//   5. fonts.css holds nothing but comments and top-level @font-face rules (no @media, @supports or @layer around
//      them, no other rule). Each rule holds exactly the six properties of Google's stylesheet (font-family,
//      font-style, font-weight, font-display, src, unicode-range).
//   6. fonts.css declares exactly the 13 faces below. Each rule writes each property once, and names one family,
//      one style and ONE weight (a range would change how a weight outside the list renders), with
//      font-display: swap.
//   7. Each face keeps the character subsets it had: one rule per subset, in the order below, each with that
//      subset's unicode-range. Where two rules of a face cover one character, the later rule wins, so order counts.
//   8. Each rule's src is one url() with format("woff2"), and no local() source: a visitor's installed copy of a
//      family must not replace the site's file. The file is a WOFF2 file inside the Fontsource package of its
//      family under node_modules, that package is a devDependency, and the package's metadata names the family.
//
// Known limits: these regressions pass the test. The list names the known forms, not every possible one. A review
// on 2026-12-17 left them open on purpose, because each needs deliberately odd code:
//   - an import() or require() whose path is a template string or a variable, such as
//     import(`@fontsource/manrope/${w}.css`);
//   - a namespace import of ./fonts.css whose name is unused (import * as F from "./fonts.css"). It counts as the
//     import of case 2, but a compiler with TypeScript's default settings may drop the line, and the site would
//     then have no web fonts;
//   - an at-rule name written with a CSS escape, such as @font\-face or @imp\ort, in a CSS file other than fonts.css
//     (in fonts.css, case 5 sees it);
//   - an @font-face rule written inside a <style> element, or another string, in a .tsx or .ts file;
//   - CSS outside src/ (a stylesheet under public/ that a page links, or a package's own CSS) is not read.
//
// Deliberate failures (each one changes nothing a visitor receives, and the test fails on purpose):
//   - the layout imports the same file under another path, such as "@/app/fonts.css" (case 2 wants "./fonts.css");
//   - a rule of fonts.css writes a family in another letter case, such as "manrope" (case 6 compares exactly);
//   - any file under src/ names a Google font host, even in a sentence for readers (case 1);
//   - the supplement lists another file before its TTF, such as a WOFF2 copy (case 4 wants the TTF alone).
import assert from "node:assert";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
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
const FAMILIES = new Set(FACES.map(([f]) => f.toLowerCase()));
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
// The six properties of every rule of Google's stylesheet, and so of every rule of fonts.css and of the supplement.
const PROPERTIES = ["font-family", "font-style", "font-weight", "font-display", "src", "unicode-range"];
// The Archivo 700 supplement in globals.css: its family, style, weight and font-display as on 2026-12-17, its
// file, and the 90 code points of its unicode-range.
const SUPPLEMENT = { family: "Archivo", style: "normal", weight: "700", display: "swap" };
// A deliberate change of the range updates SUPPLEMENT_RANGE here and the rule in globals.css together.
// Check a new range against the font files first, with a font reader such as fontTools. Every code point must be in
// public/brand/fonts/Archivo-Bold.ttf. None may be in the three Archivo files that fonts.css names (latin,
// latin-ext, vietnamese); otherwise the TTF would replace the site's file for that character. The last check, on
// 2026-12-17, found all 90 code points in the TTF and none in any of the three Archivo files.
const SUPPLEMENT_FILE = "/brand/fonts/Archivo-Bold.ttf";
const SUPPLEMENT_RANGE =
  "U+2010-2011, U+2015, U+2017, U+2021, U+2030, U+203E, U+2052, U+02D8-02D9, U+02DB, U+0302, U+0306-0307, U+030A-030C, U+030F, U+0311-0313, U+031B, U+0324, U+0326-0328, U+032E, U+0331, U+0335-0338, U+0394, U+03A9, U+03BC, U+03C0, U+2070, U+2074-2079, U+207F-2089, U+2099, U+2105, U+2116-2117, U+2126, U+212E, U+2190, U+2192, U+2194-2195, U+21A8, U+2202, U+2205-2206, U+220F, U+2211, U+2219-221A, U+221E-221F, U+2229, U+222B, U+2248, U+2260-2261, U+2264-2265, U+2302, U+2310, U+2320-2321, U+25CA, U+27E8-27E9, U+FB01-FB02";
const FONT_HOST = /fonts\.(googleapis|gstatic)\b/i;
// A module path that names a Fontsource package ("@fontsource/x", "@fontsource-variable/x/wght.css",
// "~@fontsource/x/400.css", "../node_modules/@fontsource/x/index.css").
const FONTSOURCE = /(^|[/~])@fontsource[\w-]*\//;
const SCRIPT_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;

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

const stripCssComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
// CSS at-rule names ignore letter case, so the patterns below do too.
const FONT_FACE_RULE = /@font-face\s*\{([^}]*)\}/gi;

// The code points of a unicode-range value ("U+2010-2011, U+2015"), sorted; NaN marks a value it cannot read.
function codePoints(range: string): number[] {
  const out = new Set<number>();
  for (const part of range.split(",")) {
    const m = part.trim().match(/^U\+([0-9A-F]{1,6})(?:-([0-9A-F]{1,6}))?$/i);
    if (!m) return [NaN];
    for (let c = parseInt(m[1]!, 16); c <= parseInt(m[2] ?? m[1]!, 16); c++) out.add(c);
  }
  return [...out].sort((a, b) => a - b);
}

// One @font-face rule: every declaration with all its values (a property written twice keeps both values).
type Rule = {
  decls: Map<string, string[]>;
  family: string;
  style: string;
  weight: string;
  display: string;
  range: string;
  src: string;
};
function parseFontFaces(css: string): Rule[] {
  const rules: Rule[] = [];
  for (const m of stripCssComments(css).matchAll(FONT_FACE_RULE)) {
    const decls = new Map<string, string[]>();
    for (const part of m[1]!.split(";")) {
      if (!part.trim()) continue;
      const i = part.indexOf(":");
      const key = i < 0 ? part.trim() : part.slice(0, i).trim().toLowerCase();
      const value = i < 0 ? "" : part.slice(i + 1).trim().replace(/\s+/g, " ");
      decls.set(key, [...(decls.get(key) ?? []), value]);
    }
    const one = (k: string) => decls.get(k)?.[0] ?? "";
    rules.push({
      decls,
      family: one("font-family").replace(/^["']|["']$/g, ""),
      style: one("font-style"),
      weight: one("font-weight"),
      display: one("font-display"),
      range: one("unicode-range"),
      src: one("src"),
    });
  }
  return rules;
}

// The module paths a script file names: import and export declarations, import x = require(), require() and import().
function moduleSpecifiers(file: string): string[] {
  const kind = /\.(tsx|jsx)$/.test(file) ? ts.ScriptKind.TSX : /\.(js|mjs|cjs)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, false, kind);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      out.push(n.moduleSpecifier.text);
    } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
      const e = n.moduleReference.expression;
      if (ts.isStringLiteralLike(e)) out.push(e.text);
    } else if (
      ts.isCallExpression(n) &&
      (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require")) &&
      n.arguments[0] &&
      ts.isStringLiteralLike(n.arguments[0])
    ) {
      out.push(n.arguments[0].text);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// The paths of a CSS file's @import rules, comments removed: @import "x", @import 'x', @import url(x) ...
function cssImports(css: string): string[] {
  return [...stripCssComments(css).matchAll(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1/gi)].map((m) => m[2]!);
}

async function main() {
  const fontsCss = path.join(ROOT, "src/app/fonts.css");
  const srcFiles = walk(path.join(ROOT, "src"));
  const rel = (f: string) => path.relative(ROOT, f);

  await ok("no file under src/ names a Google font host (fonts.googleapis, fonts.gstatic)", () => {
    const hits = srcFiles.filter((f) => FONT_HOST.test(readFileSync(f, "utf8"))).map(rel);
    assert.deepEqual(hits, [], `these files name a Google font host: ${hits.join(", ")}`);
  });

  await ok("the root layout imports ./fonts.css, before ./globals.css (real import statements)", () => {
    const file = path.join(ROOT, "src/app/layout.tsx");
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
    // A type-only import (import type {} from "./fonts.css") loads nothing: the compiler removes it.
    const imports = sf.statements
      .filter(ts.isImportDeclaration)
      .filter((s) => s.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword)
      .map((s) => (ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : ""));
    const fonts = imports.filter((p) => p === "./fonts.css").length;
    assert.equal(fonts, 1, `src/app/layout.tsx has ${fonts} import statements of "./fonts.css" (expected 1)`);
    assert.ok(imports.includes("./globals.css"), 'src/app/layout.tsx has no import statement of "./globals.css"');
    assert.ok(imports.indexOf("./fonts.css") < imports.indexOf("./globals.css"), "./fonts.css must be imported before ./globals.css");
  });

  await ok("no file under src/ imports a Fontsource package (script import or CSS @import)", () => {
    const hits: string[] = [];
    for (const f of srcFiles) {
      const paths = SCRIPT_FILE.test(f) ? moduleSpecifiers(f) : f.endsWith(".css") ? cssImports(readFileSync(f, "utf8")) : [];
      for (const p of paths) if (FONTSOURCE.test(p)) hits.push(`${rel(f)}: ${p}`);
    }
    assert.deepEqual(hits, [], `these files import a Fontsource package: ${hits.join("; ")}`);
  });

  await ok("no other CSS file under src/ declares one of the five families, but the Archivo 700 supplement, once", () => {
    const others: string[] = [];
    const supplements: Rule[] = [];
    for (const f of srcFiles.filter((x) => x.endsWith(".css") && x !== fontsCss)) {
      for (const r of parseFontFaces(readFileSync(f, "utf8"))) {
        if (!FAMILIES.has(r.family.toLowerCase())) continue;
        if (rel(f) === "src/app/globals.css" && r.family === "Archivo" && r.weight === "700") supplements.push(r);
        else others.push(`${rel(f)}: ${r.family} ${r.style} ${r.weight} (${r.src})`);
      }
    }
    assert.deepEqual(others, [], `@font-face rules for a site family outside fonts.css: ${others.join("; ")}`);
    assert.equal(supplements.length, 1, `src/app/globals.css must hold the Archivo 700 supplement rule exactly once (found ${supplements.length})`);
    const s = supplements[0]!;
    // Every property of the supplement, each once, with its value: an added size-adjust or a changed font-display fails.
    assert.deepEqual(
      [...s.decls.keys()].sort(),
      [...PROPERTIES].sort(),
      `the supplement rule holds exactly ${PROPERTIES.join(", ")} (it holds ${[...s.decls.keys()].join(", ")})`,
    );
    for (const [k, v] of s.decls) assert.equal(v.length, 1, `the supplement rule writes ${k} ${v.length} times`);
    assert.deepEqual(
      { family: s.family, style: s.style, weight: s.weight, display: s.display },
      SUPPLEMENT,
      "the supplement's family, font-style, font-weight or font-display changed",
    );
    const ttf = s.src.match(/^url\(\s*["']?([^"')]+)["']?\s*\) format\(["']truetype["']\)$/);
    assert.ok(ttf, `the supplement's src must be one url() with format("truetype") (${s.src})`);
    assert.equal(ttf[1], SUPPLEMENT_FILE, `the supplement's file must be ${SUPPLEMENT_FILE}`);
    assert.ok(existsSync(path.join(ROOT, "public", SUPPLEMENT_FILE)), `public${SUPPLEMENT_FILE} is missing`);
    const want = codePoints(SUPPLEMENT_RANGE);
    const have = codePoints(s.range);
    const hex = (cs: number[]) => cs.map((c) => `U+${c.toString(16).toUpperCase().padStart(4, "0")}`).join(" ");
    assert.deepEqual(
      have,
      want,
      `the supplement's unicode-range differs from SUPPLEMENT_RANGE: added ${hex(have.filter((c) => !want.includes(c))).slice(0, 200)}; ` +
        `missing ${hex(want.filter((c) => !have.includes(c)))} (see the comment above SUPPLEMENT_RANGE)`,
    );
  });

  const fontsCssText = readFileSync(fontsCss, "utf8");
  const rules = parseFontFaces(fontsCssText);

  await ok("fonts.css holds only top-level @font-face rules with Google's six properties", () => {
    const rest = stripCssComments(fontsCssText).replace(FONT_FACE_RULE, "").trim();
    assert.equal(rest, "", `fonts.css holds something other than comments and top-level @font-face rules: ${rest.slice(0, 120)}`);
    for (const r of rules) {
      assert.deepEqual(
        [...r.decls.keys()].sort(),
        [...PROPERTIES].sort(),
        `${r.family} ${r.style} ${r.weight}: a rule holds exactly ${PROPERTIES.join(", ")}`,
      );
    }
  });

  await ok("fonts.css declares exactly the 13 faces, one weight per rule, font-display: swap", () => {
    for (const r of rules) {
      for (const [k, v] of r.decls) {
        assert.equal(v.length, 1, `${r.family} ${r.style} ${r.weight}: property "${k}" is written ${v.length} times`);
      }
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

  await ok("each rule's src is one WOFF2 file of its family's Fontsource package (a devDependency), no local()", () => {
    const pkg = JSON.parse(read("package.json"));
    for (const r of rules) {
      const what = `${r.family} ${r.style} ${r.weight}`;
      assert.ok(!/\blocal\s*\(/i.test(r.src), `${what}: a local() source (${r.src})`);
      const m = r.src.match(/^url\("([^"]+)"\) format\("woff2"\)$/);
      assert.ok(m, `${what}: src must be exactly url("…") format("woff2") (${r.src})`);
      const url = m[1]!;
      const file = path.resolve(path.dirname(fontsCss), url);
      const parts = path.relative(path.join(ROOT, "node_modules"), file).split(path.sep);
      assert.ok(parts[0] === "@fontsource" || parts[0] === "@fontsource-variable", `${url}: not in a Fontsource package`);
      assert.equal(parts[2], "files", `${url}: not in the package's files/ folder`);
      const name = `${parts[0]}/${parts[1]}`;
      assert.ok(pkg.devDependencies?.[name], `${name} is not in devDependencies`);
      const id = parts[1]!;
      assert.match(
        parts[3]!,
        new RegExp(`^${id}-[a-z-]+-(wght|${r.weight})-${r.style}\\.woff2$`),
        `${url}: file name does not match ${what}`,
      );
      assert.ok(existsSync(file), `${url}: missing (run npm ci)`);
      assert.ok(statSync(file).size > 0, `${url}: empty`);
      assert.equal(readFileSync(file).subarray(0, 4).toString("latin1"), "wOF2", `${url}: not a WOFF2 file`);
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
