// What this repository assumes about the packages the round of 2026-12-16 moved, one block per package that has no
// contract script of its own (resend, stripe, docx and the Anthropic SDK keep theirs). Each block drives the real
// installed package. Run: npm run test:pkgassumptions (tsx, no network, no DB, no key, no server).
//
//   maxmind (5.1.0 -> 5.1.1): 5.1.0 pinned mmdb-lib 3.0.3 exactly and so kept its own copy; 5.1.1 asks 3.0.5, which
//   fixes the decoder's circular pointers and out-of-memory errors on a damaged file. The module's src/tracking/ip-org.ts
//   opens the GeoLite2-ASN database with open() and reads it with reader.get(ip).
//   postgres (3.4.9 -> 3.4.11): 3.4.11 stops treating any object with a `raw` array as a tagged template (a JSON body
//   could become SQL); 3.4.10 keeps a connection usable after a query fails to build. drizzle's call shape and the Date
//   serializer stay as they were.
//   sharp (0.35.5 -> 0.35.6): leak and validation fixes; one copy for Next and the module; the module's hero step
//   (metadata, stats stdev, resize and WebP, blur placeholder) runs on it; the prebuilt glibc binding loads.
//   tsx (4.23.15 -> 4.23.16): the transform cache moves to a private tsx-cache-<uid> folder (0700); a folder others
//   can read is not used.
//   vitest (5.1.1 -> 5.1.2): bug fixes; one copy, which the module (devDependency ^5.1.1) resolves.
import assert from "node:assert";
import { createRequire } from "node:module";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { summaryGuard } from "./lib/summary-guard";

const ROOT = path.resolve(import.meta.dirname, "..");
const req = createRequire(path.join(ROOT, "package.json"));

let passed = 0;
async function ok(name: string, fn: () => void | Promise<void>) {
  guard.step(name);
  await fn();
  passed++;
  console.log(`  ok   ${name}`);
}

const version = (pkgJson: string) => (JSON.parse(readFileSync(pkgJson, "utf8")) as { version: string }).version;

// ---- a minimal MaxMind DB (format 2.0), built here so the test needs no 12 MB download -----------------------------
// One IPv4 network, 1.2.3.0/24, mapped to an ASN record shaped like GeoLite2-ASN's; every other address has no data.
function mmdbValue(v: unknown): Buffer {
  // Control byte: type in the top 3 bits (0 = extended, the type then follows as type - 7), size in the low 5 bits;
  // a size of 29 to 284 is written as 29 plus one byte after the control (and type) bytes.
  const ctrl = (type: number, size: number) => {
    assert.ok(size < 285);
    const sizeBits = size < 29 ? size : 29;
    const extra = size < 29 ? [] : [size - 29];
    if (type <= 7) return Buffer.from([(type << 5) | sizeBits, ...extra]);
    return Buffer.from([sizeBits, type - 7, ...extra]);
  };
  if (typeof v === "string") {
    const b = Buffer.from(v, "utf8");
    return Buffer.concat([ctrl(2, b.length), b]);
  }
  if (typeof v === "number") {
    // uint32 (type 6) for small integers, uint16 (type 5) when it fits; minimal big-endian bytes.
    const bytes: number[] = [];
    for (let n = v; n > 0; n = Math.floor(n / 256)) bytes.unshift(n % 256);
    return Buffer.concat([ctrl(v < 65536 ? 5 : 6, bytes.length), Buffer.from(bytes)]);
  }
  if (typeof v === "bigint") {
    const bytes: number[] = [];
    for (let n = v; n > 0n; n /= 256n) bytes.unshift(Number(n % 256n));
    return Buffer.concat([ctrl(9, bytes.length), Buffer.from(bytes)]);
  }
  if (Array.isArray(v)) return Buffer.concat([ctrl(11, v.length), ...v.map(mmdbValue)]);
  const entries = Object.entries(v as Record<string, unknown>);
  assert.ok(entries.length < 29);
  return Buffer.concat([ctrl(7, entries.length), ...entries.flatMap(([k, x]) => [mmdbValue(k), mmdbValue(x)])]);
}

function buildAsnMmdb(): Buffer {
  const prefix = [1, 2, 3].flatMap((o) => Array.from({ length: 8 }, (_, i) => (o >> (7 - i)) & 1)); // 24 bits
  const nodeCount = prefix.length; // one node per bit on the path
  const data = mmdbValue({ autonomous_system_number: 64500, autonomous_system_organization: "Example Org" });
  const dataPointer = nodeCount + 16; // offset 0 in the data section
  const tree = Buffer.alloc(nodeCount * 6); // record size 24: two 3-byte records per node
  for (let i = 0; i < nodeCount; i++) {
    const next = i + 1 < nodeCount ? i + 1 : dataPointer;
    const left = prefix[i] === 0 ? next : nodeCount; // nodeCount = "no data"
    const right = prefix[i] === 1 ? next : nodeCount;
    tree.writeUIntBE(left, i * 6, 3);
    tree.writeUIntBE(right, i * 6 + 3, 3);
  }
  const meta = mmdbValue({
    node_count: nodeCount,
    record_size: 24,
    ip_version: 4,
    database_type: "GeoLite2-ASN",
    languages: ["en"],
    binary_format_major_version: 2,
    binary_format_minor_version: 0,
    build_epoch: 1796000000n,
    description: { en: "package-assumption test" },
  });
  return Buffer.concat([tree, Buffer.alloc(16), data, Buffer.from("\xAB\xCD\xEFMaxMind.com", "latin1"), meta]);
}

async function main() {
  // ---- maxmind ---------------------------------------------------------------------------------------------------
  await ok("maxmind: 5.1.1 or later, and it resolves the one root mmdb-lib >= 3.0.5 (5.1.0 kept its own 3.0.3)", () => {
    const mmDir = path.dirname(req.resolve("maxmind/package.json"));
    const v = version(path.join(mmDir, "package.json"));
    assert.ok(/^5\./.test(v) && v !== "5.1.0" && !/^5\.0\./.test(v), `maxmind ${v}`);
    const libPkg = createRequire(path.join(mmDir, "package.json")).resolve("mmdb-lib/package.json");
    assert.equal(path.dirname(libPkg), path.join(ROOT, "node_modules/mmdb-lib"), `maxmind resolves ${libPkg}`);
    const lv = version(libPkg);
    assert.ok(/^3\.0\.([5-9]|\d\d)/.test(lv), `mmdb-lib ${lv}`);
  });

  await ok("maxmind: open() reads a GeoLite2-ASN-shaped database and get() answers as ip-org.ts reads it", async () => {
    const { open, validate } = req("maxmind") as {
      open: (p: string) => Promise<{ get: (ip: string) => Record<string, unknown> | null; metadata: { databaseType: string } }>;
      validate: (ip: string) => boolean;
    };
    const dir = mkdtempSync(path.join(os.tmpdir(), "aiw-mmdb-"));
    try {
      const file = path.join(dir, "GeoLite2-ASN.mmdb");
      writeFileSync(file, buildAsnMmdb());
      const reader = await open(file);
      assert.equal(reader.metadata.databaseType, "GeoLite2-ASN");
      assert.deepEqual(reader.get("1.2.3.4"), { autonomous_system_number: 64500, autonomous_system_organization: "Example Org" });
      assert.equal(reader.get("1.2.4.4"), null);
      assert.equal(reader.get("8.8.8.8"), null);
      assert.equal(validate("1.2.3.4"), true);
      assert.equal(validate("not-an-ip"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ---- postgres (3.4.9 -> 3.4.11) --------------------------------------------------------------------------------
  // drizzle-orm's postgres-js session sends every query through client.unsafe(text, params); the module builds the
  // client with postgres(url, options). No query below runs: postgres.js connects only when a query is awaited.
  {
    const postgres = req("postgres") as (url: string, o: object) => {
      (strings: unknown, ...args: unknown[]): unknown;
      unsafe: (q: string, p: unknown[]) => Promise<unknown> & { tagged: boolean; strings: unknown; args: unknown[] };
      options: { serializers: Record<number, (x: unknown) => string> };
      end: (o: { timeout: number }) => Promise<void>;
    };
    const sql = postgres("postgres://nobody:none@127.0.0.1:9/none", { max: 1, connect_timeout: 1 });
    try {
      await ok("postgres 3.4.11: an object with a raw array (parsed JSON, say) passed to sql() is a helper, not a tagged template", () => {
        const body = JSON.parse('{"raw": [], "0": "(x) select 1"}') as unknown;
        const built = sql(body);
        assert.ok(!(built instanceof Promise), "sql(object with raw) built a query from it (fixed in 3.4.11)");
      });

      await ok("postgres: unsafe(text, params), the call drizzle makes, still builds an untagged query of that text and those params", () => {
        const q = sql.unsafe("select $1::int as n", [1]);
        assert.ok(q instanceof Promise);
        assert.equal(q.tagged, false);
        assert.deepEqual(q.strings, ["select $1::int as n"]);
        assert.deepEqual(q.args, [1]);
      });

      await ok("postgres: a Date bound as timestamptz (oid 1184) is still sent as its ISO string", () => {
        assert.equal(sql.options.serializers[1184](new Date(Date.UTC(2026, 11, 16, 12, 0, 0))), "2026-12-16T12:00:00.000Z");
      });
    } finally {
      await sql.end({ timeout: 0 });
    }
  }

  // ---- sharp (0.35.5 -> 0.35.6) ----------------------------------------------------------------------------------
  // Next's image optimizer and the module's blog hero step (packages/aicompany/src/blog/hero.ts) load sharp; the root
  // `overrides` entry keeps one copy. The hero step reads metadata() and the channel stdev from stats(), resizes to
  // 1200x630 cover as WebP and makes a 16-pixel blurred WebP placeholder. 0.35.6 fixes memory leaks, makes stats()
  // min/max floats (the hero step reads only stdev) and makes metadata() and stats() reject reliably on bad input.
  await ok("sharp: 0.35.6 or later, one copy that next and the module both resolve, and the override stays ^0.35.5", () => {
    const sharpDir = path.join(ROOT, "node_modules/sharp");
    const v = version(path.join(sharpDir, "package.json"));
    const m = /^0\.(\d+)\.(\d+)$/.exec(v);
    assert.ok(m && Number(m[1]) === 35 && Number(m[2]) >= 6, `sharp ${v}`);
    const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as { packages: Record<string, unknown> };
    assert.deepEqual(Object.keys(lock.packages).filter((k) => k === "node_modules/sharp" || k.endsWith("/node_modules/sharp")), ["node_modules/sharp"]);
    const fromNext = createRequire(req.resolve("next/package.json")).resolve("sharp");
    const fromModule = createRequire(path.join(ROOT, "packages/aicompany/package.json")).resolve("sharp");
    for (const [who, p] of [["next", fromNext], ["the module", fromModule]]) {
      assert.ok(p.startsWith(sharpDir + path.sep), `${who} resolves sharp at ${p}`);
    }
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      overrides: Record<string, string>;
    };
    assert.equal(pkg.overrides.sharp, "^0.35.5");
    assert.equal(pkg.overrides.postcss, "^8.5.29");
    assert.equal(pkg.dependencies.sharp, "^0.35.5");
  });

  await ok("sharp: the module's hero step validates, resizes and blurs through the installed sharp", async () => {
    const { validateHeroImage, processHeroImage, generateBlurDataUrl, HERO_WIDTH, HERO_HEIGHT } = await import(
      "@aicompany/core/blog/hero"
    );
    const sharp = req("sharp") as (o?: unknown) => {
      png: (o?: object) => { toBuffer: () => Promise<Buffer> };
      metadata: () => Promise<{ width?: number; height?: number; format?: string }>;
    };
    const noisy = await sharp({ create: { width: 800, height: 420, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 40 } } })
      .png()
      .toBuffer();
    assert.equal(await validateHeroImage(noisy), null);
    const solid = await sharp({ create: { width: 800, height: 420, channels: 3, background: { r: 30, g: 90, b: 160 } } })
      .png({ compressionLevel: 0 })
      .toBuffer();
    assert.ok(solid.length >= 10_240, `solid test image is ${solid.length} bytes`);
    assert.equal(await validateHeroImage(solid), "image is effectively solid/blank (near-zero variance)");
    await assert.rejects(validateHeroImage(Buffer.alloc(20_000, 7)), "a buffer that is no image must reject, not pass");
    const hero = await processHeroImage(noisy);
    assert.deepEqual(
      await sharp(hero).metadata().then((x) => [x.format, x.width, x.height]),
      ["webp", HERO_WIDTH, HERO_HEIGHT],
    );
    const blur = await generateBlurDataUrl(noisy);
    assert.match(blur, /^data:image\/webp;base64,/);
    const tiny = await sharp(Buffer.from(blur.split(",")[1], "base64")).metadata();
    assert.deepEqual([tiny.format, tiny.width], ["webp", 16]);
  });

  await ok("sharp: the prebuilt glibc binding of the installed version is the one loaded under this Node (no local build)", () => {
    req("sharp");
    // The binding loads libvips by a relative path (lib/../../sharp-libvips-…), so normalise every entry.
    const objs = (process.report.getReport() as unknown as { sharedObjects: string[] }).sharedObjects.map((o) => path.resolve(o));
    const bindings = objs.filter((o) => /[\\/]sharp-[a-z0-9.-]+\.node$/.test(o));
    const v = version(path.join(ROOT, "node_modules/sharp/package.json"));
    assert.deepEqual(
      bindings,
      [path.join(ROOT, `node_modules/@img/sharp-linux-x64/lib/sharp-linux-x64-${v}.node`)],
      `loaded sharp bindings: ${JSON.stringify(bindings)} (the servers are Ubuntu x64, glibc)`,
    );
    assert.ok(
      objs.some((o) => o.startsWith(path.join(ROOT, "node_modules/@img/sharp-libvips-linux-x64/lib") + path.sep)),
      "libvips must come from @img/sharp-libvips-linux-x64",
    );
    assert.ok(!objs.some((o) => o.includes(`${path.sep}sharp${path.sep}src${path.sep}build${path.sep}`)), "a locally built binding was loaded");
  });

  // ---- tsx (4.23.15 -> 4.23.16) ----------------------------------------------------------------------------------
  // Every test:* script and several units on the server (post-install.sh's timers, setup-vm.sh's config-json,
  // blog-nightly and blog-digest units) run tsx, as more than one account. 4.23.16 keeps the transform cache in its own
  // tmpdir/tsx-cache-<uid> folder, mode 0700, and refuses to use one that other accounts can read or write.
  {
    const { spawnSync } = await import("node:child_process");
    const cli = path.join(ROOT, "node_modules/tsx/dist/cli.mjs");
    const uid = process.getuid?.() ?? -1;
    const runIn = (tmp: string) => {
      const src = path.join(tmp, "probe.ts");
      writeFileSync(src, "const n: number = 41;\nconsole.log(n + 1);\n");
      return spawnSync(process.execPath, [cli, src], { env: { ...process.env, TMPDIR: tmp }, encoding: "utf8" });
    };

    await ok("tsx 4.23.16: the transform cache goes to a private tsx-cache-<uid> folder (0700, this account's)", () => {
      const tmp = mkdtempSync(path.join(os.tmpdir(), "aiw-tsxcache-"));
      try {
        const r = runIn(tmp);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout, "42\n");
        const cacheDir = path.join(tmp, `tsx-cache-${uid}`);
        const st = statSync(cacheDir);
        assert.ok(st.isDirectory() && st.uid === uid, `${cacheDir} is not this account's folder`);
        assert.equal(st.mode & 0o077, 0, `cache folder mode ${(st.mode & 0o777).toString(8)}`);
        assert.ok(readdirSync(cacheDir).length > 0, "nothing was cached");
        const pipes = path.join(tmp, `tsx-${uid}`);
        const leftover = existsSync(pipes) ? readdirSync(pipes) : [];
        assert.deepEqual(leftover, [], "transform cache files left in the shared tsx-<uid> folder");
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });

    await ok("tsx: a cache folder others can read is left unused, and the script still runs", () => {
      const tmp = mkdtempSync(path.join(os.tmpdir(), "aiw-tsxcache-"));
      try {
        const cacheDir = path.join(tmp, `tsx-cache-${uid}`);
        mkdirSync(cacheDir);
        chmodSync(cacheDir, 0o755);
        const r = runIn(tmp);
        assert.equal(r.status, 0, r.stderr);
        assert.equal(r.stdout, "42\n");
        assert.deepEqual(readdirSync(cacheDir), [], "tsx wrote its cache into a folder other accounts can read");
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });
  }

  // ---- vitest (5.1.1 -> 5.1.2) -----------------------------------------------------------------------------------
  // The host runs vitest only for test:audiofallback; the module asks for it as a devDependency (^5.1.1). A second copy
  // nested under packages/aicompany would mean two runners with different fixes (the v1.179.0 pin hit exactly that).
  await ok("vitest: 5.1.2 or later, one copy, which the module resolves inside its own range", () => {
    const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as { packages: Record<string, { version?: string }> };
    const copies = Object.keys(lock.packages).filter((k) => k === "node_modules/vitest" || k.endsWith("/node_modules/vitest"));
    assert.deepEqual(copies, ["node_modules/vitest"]);
    const v = lock.packages["node_modules/vitest"].version ?? "";
    const [major, minor, patch] = v.split(".").map(Number);
    assert.ok(major === 5 && (minor > 1 || (minor === 1 && patch >= 2)), `vitest ${v}`);
    const fromModule = createRequire(path.join(ROOT, "packages/aicompany/package.json")).resolve("vitest");
    assert.ok(fromModule.startsWith(path.join(ROOT, "node_modules/vitest") + path.sep), `the module resolves vitest at ${fromModule}`);
    const modRange = (JSON.parse(readFileSync(path.join(ROOT, "packages/aicompany/package.json"), "utf8")) as { devDependencies: Record<string, string> }).devDependencies.vitest;
    assert.match(modRange, /^\^5\.1\.[01]$/, `the module asks vitest ${modRange}; recheck the one-copy proof`);
  });

  guard.reached();
  console.log(`\npackage-assumptions: ${passed} passed`);
}

// This script cannot exit 0 without reaching its summary (scripts/lib/summary-guard.ts).
const guard = summaryGuard("package-assumption-tests");
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
