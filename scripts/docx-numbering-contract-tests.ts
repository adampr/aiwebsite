/**
 * docx numbering contract tests (ARCHITECTURE.md governance export).
 *
 *   npm run test:docxnumbering
 *
 * Pure, no network. src/lib/governance/docx.ts renderDocx gives every
 * ordered list its OWN numbering reference (gov-num-N) with two levels and
 * relies on the docx package to:
 *   1. write one concrete w:num per reference, each pointing at its own
 *      w:abstractNum (so a later list never continues an earlier list's count);
 *   2. copy level 0's `start` into a w:lvlOverride/w:startOverride on that
 *      concrete w:num (the literal first number: "4. x" renders 4, 5, ...);
 *   3. write level 1's `start` as the abstract level's w:start (the restart
 *      value Word uses each time level 0 fires).
 * docx 9.12.0 (#3768) also writes a startOverride for EVERY configured level
 * of a concrete instance; this test accepts a level-1 override only when it
 * equals the level's own start (the rendering is then unchanged) and prints
 * which shape the installed docx writes (measured: 9.11.0 {"0":"4"}, 9.12.0
 * {"0":"4","1":"3"}). This mirrors renderDocx's config
 * shape (level 0 first, explicit level-1 start) without needing a
 * GovernanceDoc. It also pins the font-embedding package shape that
 * src/lib/rfp/export.ts embedPlainFonts rewrites (see that section below).
 * Added by the 2026-10-19 dependency round 2 (docx 9.11.0 -> 9.12.0);
 * style-id uniqueness and the default tab stop added 2026-10-24
 * (docx 9.12.0 -> 9.14.0); U+FFFE/U+FFFF and per-document drawing ids added
 * 2026-12-16 (docx 9.15.4 -> 9.17.0).
 */
import { summaryGuard } from "./lib/summary-guard";
import { isDeepStrictEqual } from "node:util";
import JSZip from "jszip";
import { AlignmentType, Document, ImageRun, LevelFormat, Packer, Paragraph } from "docx";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = isDeepStrictEqual(actual, expected);
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : `\n     got  ${JSON.stringify(actual)}\n     want ${JSON.stringify(expected)}`}`);
}

const cfgs = [
  { reference: "gov-num-0", start: 4, subStart: 3 },
  { reference: "gov-num-1", start: 1, subStart: 1 },
];

async function main() {
  const doc = new Document({
    numbering: {
      config: cfgs.map((c) => ({
        reference: c.reference,
        levels: [
          { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START, start: c.start },
          { level: 1, format: LevelFormat.LOWER_LETTER, text: "%2.", alignment: AlignmentType.START, start: c.subStart },
        ],
      })),
    },
    sections: [
      {
        children: cfgs.flatMap((c) => [
          new Paragraph({ text: `${c.reference} a`, numbering: { reference: c.reference, level: 0 } }),
          new Paragraph({ text: `${c.reference} a.i`, numbering: { reference: c.reference, level: 1 } }),
          new Paragraph({ text: `${c.reference} b`, numbering: { reference: c.reference, level: 0 } }),
        ]),
      },
    ],
  });
  const zip = await JSZip.loadAsync(await Packer.toBuffer(doc));
  const numberingXml = (await zip.file("word/numbering.xml")?.async("string")) ?? "";
  const documentXml = (await zip.file("word/document.xml")?.async("string")) ?? "";

  // abstractNumId -> { ilvl -> w:start }
  const abstracts = new Map<string, Map<string, string>>();
  for (const m of numberingXml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const lv = new Map<string, string>();
    for (const l of m[2].matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)) {
      const s = /<w:start w:val="(\d+)"/.exec(l[2]);
      if (s) lv.set(l[1], s[1]);
    }
    abstracts.set(m[1], lv);
  }
  // numId -> { abstractNumId, overrides: ilvl -> startOverride }
  const nums = new Map<string, { abs: string; overrides: Record<string, string> }>();
  for (const m of numberingXml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const abs = /<w:abstractNumId w:val="(\d+)"/.exec(m[2])?.[1] ?? "";
    const overrides: Record<string, string> = {};
    for (const o of m[2].matchAll(/<w:lvlOverride w:ilvl="(\d+)">\s*<w:startOverride w:val="(\d+)"/g)) overrides[o[1]] = o[2];
    nums.set(m[1], { abs, overrides });
  }
  // numIds the document's paragraphs use, in order of first use
  const used: string[] = [];
  for (const m of documentXml.matchAll(/<w:numId w:val="(\d+)"/g)) if (!used.includes(m[1])) used.push(m[1]);

  check("two lists use two distinct concrete w:num ids", used.length, 2);
  const absIds = used.map((id) => nums.get(id)?.abs);
  check("each concrete w:num points at its own abstractNum", new Set(absIds).size, 2);
  cfgs.forEach((c, i) => {
    const n = nums.get(used[i]);
    const abs = abstracts.get(n?.abs ?? "");
    check(`${c.reference}: level 0 startOverride = ${c.start}`, n?.overrides["0"], String(c.start));
    check(`${c.reference}: abstract level 0 w:start = ${c.start}`, abs?.get("0"), String(c.start));
    check(`${c.reference}: abstract level 1 w:start = ${c.subStart}`, abs?.get("1"), String(c.subStart));
    const l1 = n?.overrides["1"];
    check(`${c.reference}: a level-1 startOverride, if written, equals the level's own start`, l1 === undefined || l1 === String(c.subStart), true);
    console.log(`info ${c.reference}: overrides written ${JSON.stringify(n?.overrides)}`);
  });

  // ── font embedding (src/lib/rfp/export.ts renderRfpDocx -> embedPlainFonts) ──
  // export.ts passes `fonts: [{ name, data }]` and then rewrites the packed
  // zip, relying on docx writing: word/fontTable.xml <w:font w:name="N"> with
  // <w:embedRegular r:id> and a w:fontKey, word/_rels/fontTable.xml.rels
  // Targets ending ".odttf" that exist in the zip, and a [Content_Types].xml
  // <Default Extension="odttf">. If any of these moves, embedPlainFonts
  // silently returns the obfuscated package (LibreOffice then falls back).
  const fontDoc = new Document({
    fonts: [{ name: "Contract Sans", data: Buffer.alloc(256, 7) }],
    sections: [{ children: [new Paragraph({ text: "font" })] }],
  });
  const fz = await JSZip.loadAsync(await Packer.toBuffer(fontDoc));
  const ft = (await fz.file("word/fontTable.xml")?.async("string")) ?? "";
  const frels = (await fz.file("word/_rels/fontTable.xml.rels")?.async("string")) ?? "";
  const ct = (await fz.file("[Content_Types].xml")?.async("string")) ?? "";
  const fm = /<w:font w:name="Contract Sans">([\s\S]*?)<\/w:font>/.exec(ft);
  const rid = fm?.[1].match(/<w:embedRegular[^>]*r:id="([^"]+)"/)?.[1];
  const fkey = /w:fontKey="\{[^}]+\}"/.test(fm?.[1] ?? "");
  const target = rid ? new RegExp(`<Relationship[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(frels)?.[1] : undefined;
  check("fonts: fontTable has the named font with an embedRegular r:id and a fontKey", [Boolean(fm), Boolean(rid), fkey], [true, true, true]);
  check("fonts: its rel target is an .odttf part that exists in the zip", [target?.endsWith(".odttf"), target ? Boolean(fz.file(`word/${target}`)) : false], [true, true]);
  check("fonts: [Content_Types].xml has the odttf Default", /<Default [^>]*Extension="odttf"[^>]*\/>/.test(ct), true);

  // ── package defaults the RFP pin depends on (docx 9.13/9.14, 2026-10-24) ──
  // export.ts and governance/docx.ts add no paragraph styles of their own
  // and set explicit tab stops, so docx's growing default style set must not
  // repeat a styleId, and the written default tab stop must be Word's own
  // half inch (720 twips), which leaves Word's layout unchanged.
  const dz = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ text: "x" })] }] })));
  const styleIds = [...((await dz.file("word/styles.xml")?.async("string")) ?? "").matchAll(/w:styleId="([^"]+)"/g)].map((m) => m[1]);
  check("styles: every styleId docx writes is unique", styleIds.length > 0 && new Set(styleIds).size === styleIds.length, true);
  const tab = /<w:defaultTabStop w:val="(\d+)"\/>/.exec((await dz.file("word/settings.xml")?.async("string")) ?? "")?.[1];
  check("settings: default tab stop, if written, is 720 twips", tab === undefined || tab === "720", true);
  console.log(`info styles written: ${styleIds.length}; defaultTabStop ${tab ?? "absent"}`);

  // ── docx 9.15.0 (round of 2026-11-15, 9.14.0 -> 9.15.4) ──
  // 9.15.0 swaps docx's own zip writer (JSZip -> fflate): every check above
  // already reads the packer output back through JSZip, as export.ts
  // embedPlainFonts does. 9.15.0 also strips the control characters XML 1.0
  // forbids; RFP and governance text arrive from PDF extraction and model
  // output, where a stray \u000B or \u0001 used to make a document Word
  // refuses to open. Pinned: none survives, and the text around them does.
  const cz = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ text: "alpha\u000Bbeta\u0001gamma" })] }] })));
  const cxml = (await cz.file("word/document.xml")?.async("string")) ?? "";
  check("text: no XML-forbidden control character survives in document.xml", /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(cxml), false);
  check("text: the words around them are kept", ["alpha", "beta", "gamma"].every((w) => cxml.includes(w)), true);

  // ── docx 9.16 / 9.17 (round of 2026-12-16, 9.15.4 -> 9.17.0) ──
  // 9.17.0 also leaves out U+FFFE and U+FFFF, which XML 1.0 forbids as well;
  // the same PDF and model text can carry them.
  const nz = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ text: "alpha￾beta￿gamma" })] }] })));
  const nxml = (await nz.file("word/document.xml")?.async("string")) ?? "";
  check("text: U+FFFE and U+FFFF do not survive in document.xml (9.17.0)", /[￾￿]/.test(nxml), false);
  check("text: the words around them are kept (U+FFFE, U+FFFF)", ["alpha", "beta", "gamma"].every((w) => nxml.includes(w)), true);
  // 9.16.2 numbers drawing ids within each document. export.ts packs several
  // images per RFP document in one long-lived server process: the ids must be
  // unique inside a document, and the same document now packs to the same XML
  // however many documents the process made before it.
  const onePx = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const imageDocXml = async () => {
    const img = () => new ImageRun({ type: "png", data: onePx, transformation: { width: 10, height: 10 } });
    const z = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [img(), img()] })] }] })));
    return (await z.file("word/document.xml")?.async("string")) ?? "";
  };
  const firstXml = await imageDocXml();
  const secondXml = await imageDocXml();
  const docPrIds = [...firstXml.matchAll(/<wp:docPr id="(\d+)"/g)].map((m) => m[1]);
  check("images: two drawings, with docPr ids unique inside the document", [docPrIds.length, new Set(docPrIds).size], [2, 2]);
  check("images: the same document packs to the same document.xml (9.16.2)", firstXml === secondXml, true);

  guard.reached();
  console.log(failures === 0 ? "docx numbering contract: all checks passed" : `docx numbering contract: ${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

// This script cannot exit 0 without reaching its summary (scripts/lib/summary-guard.ts).
const guard = summaryGuard("docx numbering contract");
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
