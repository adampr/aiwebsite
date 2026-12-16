// Advisory floors of the package round of 2026-12-16: each block pins one advisory the round closed by a lock move,
// on the copies THIS install really holds, and checks that the calls this site's tree makes still work on the fixed
// version. Run: npm run test:advisoryfloors (tsx, no network, no DB, no key, no server).
//
//   semver (GHSA-rfgr-cjwv-66j6, range parsing time grows with the square of a run of "=" or "v"; fixed in 6.3.2 and
//   7.8.6): every copy in the lock and on disk is on a fixed version, every copy parses the crafted range quickly, and
//   the calls its owners make (sharp at load, the lint plugins) still answer the same.
//   cross-spawn (three Windows-only advisories; fixed in 7.1.1): eslint's copy is fixed and its one call shape works.
import assert from "node:assert";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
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

type LockEntry = { version?: string; dependencies?: Record<string, string>; dev?: boolean; optional?: boolean };
const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as {
  packages: Record<string, LockEntry>;
};

/** Every lock path of a package, e.g. "node_modules/semver" and "node_modules/x/node_modules/semver". */
function lockPaths(name: string): string[] {
  const tail = `node_modules/${name}`;
  return Object.keys(lock.packages).filter((k) => k === tail || k.endsWith(`/${tail}`));
}

function installedVersion(lockPath: string): string {
  const pj = path.join(ROOT, lockPath, "package.json");
  assert.ok(existsSync(pj), `${lockPath} is in the lock but not installed`);
  return (JSON.parse(readFileSync(pj, "utf8")) as { version: string }).version;
}

/** a >= b for plain x.y.z versions. */
function atLeast(v: string, floor: string): boolean {
  const a = v.split(/[.-]/).slice(0, 3).map(Number);
  const b = floor.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

async function main() {
  // ---- semver (GHSA-rfgr-cjwv-66j6) ------------------------------------------------------------------------------
  const semverPaths = lockPaths("semver");
  console.log(`semver copies: ${semverPaths.map((p) => `${p}@${installedVersion(p)}`).join(", ")}`);

  await ok("semver: every copy in the lock and on disk is on a fixed version (6.x >= 6.3.2, 7.x >= 7.8.6, no older line)", () => {
    assert.ok(semverPaths.length > 0, "no semver in the lock: this block reads the wrong file");
    for (const p of semverPaths) {
      const inLock = lock.packages[p].version!;
      const onDisk = installedVersion(p);
      assert.equal(onDisk, inLock, `${p}: installed ${onDisk}, lock ${inLock}`);
      const major = Number(onDisk.split(".")[0]);
      assert.ok(major === 6 || major === 7, `${p}@${onDisk}: a semver line this block does not know`);
      assert.ok(atLeast(onDisk, major === 6 ? "6.3.2" : "7.8.6"), `${p}@${onDisk} is still open to GHSA-rfgr-cjwv-66j6`);
    }
  });

  await ok("semver: every copy parses the advisory's crafted range in under 400 ms (6.3.1 and 7.8.5 took about 2 s here)", () => {
    const crafted = "> " + "=".repeat(16000);
    for (const p of semverPaths) {
      const semver = req(path.join(ROOT, p)) as { validRange: (r: string) => string | null };
      const t = process.hrtime.bigint();
      semver.validRange(crafted);
      const ms = Number(process.hrtime.bigint() - t) / 1e6;
      assert.ok(ms < 400, `${p}@${installedVersion(p)} took ${ms.toFixed(0)} ms`);
    }
  });

  await ok("semver: the calls the tree makes answer as before on every copy (coerce, satisfies, validRange, lt, gte)", () => {
    for (const p of semverPaths) {
      const s = req(path.join(ROOT, p)) as {
        coerce: (v: string) => { version: string } | null;
        satisfies: (v: string, r: string, o?: object) => boolean;
        validRange: (r: string) => string | null;
        lt: (a: string, b: string) => boolean;
        gte: (a: string, b: string) => boolean;
      };
      const at = `${p}@${installedVersion(p)}`;
      // sharp (dist/libvips.cjs) coerces its minimum libvips label at load, and compares versions with gte/satisfies.
      assert.equal(s.coerce("8.17.3-rc1")?.version, "8.17.3", at);
      assert.equal(s.satisfies("8.17.3", ">=8.17.3"), true, at);
      assert.equal(s.satisfies("8.17.2", ">=8.17.3"), false, at);
      // eslint-plugin-react (lib/util/version.js) checks the React version against rule ranges; typescript-estree
      // (dist/version-check.js) checks the TypeScript version with includePrerelease.
      assert.equal(s.satisfies("19.3.1", ">= 16.3.0"), true, at);
      assert.equal(s.satisfies("6.0.3", ">= 6.0.0 || >= 6.0.1-rc || >= 6.0.0-beta", { includePrerelease: true }), true, at);
      assert.equal(s.validRange(">=4.8.4 <6.1.0"), ">=4.8.4 <6.1.0", at);
      assert.equal(s.validRange("not a range"), null, at);
      assert.equal(s.lt("6.0.3", "6.1.0"), true, at);
      assert.equal(s.gte("22.24.0", "20.9.0"), true, at);
    }
  });

  await ok("semver: sharp, the one production owner, still loads its libvips through its semver check", () => {
    const sharp = req("sharp") as { versions: { vips?: string } };
    assert.match(String(sharp.versions.vips), /^\d+\.\d+\.\d+/);
  });

  // ---- cross-spawn (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f; Windows only; fixed in 7.1.1) -----
  // eslint is the only owner (^7.0.6, dev tree). It spawns only for --env-info (node -v, npm -v) and --inspect-config;
  // `npm run lint` uses neither. The servers and the dev box run Linux, where none of the three is reachable.
  await ok("cross-spawn: eslint resolves one cross-spawn >= 7.1.1 on the 7.x line, and every lock copy is fixed", () => {
    const eslintDir = path.dirname(req.resolve("eslint/package.json"));
    const csPkg = createRequire(path.join(eslintDir, "package.json")).resolve("cross-spawn/package.json");
    const v = (JSON.parse(readFileSync(csPkg, "utf8")) as { version: string }).version;
    assert.ok(v.startsWith("7.") && atLeast(v, "7.1.1"), `eslint -> cross-spawn ${v}`);
    for (const p of lockPaths("cross-spawn")) {
      const lv = installedVersion(p);
      assert.ok(atLeast(lv, "7.1.1"), `${p}@${lv} is still open`);
    }
  });

  await ok("cross-spawn: the call eslint's --env-info makes (spawn.sync with utf8) still returns the child's output", () => {
    const eslintDir = path.dirname(req.resolve("eslint/package.json"));
    const spawn = createRequire(path.join(eslintDir, "package.json"))("cross-spawn") as {
      sync: (cmd: string, args: string[], o: object) => { error?: Error | null; status: number | null; stdout: string };
    };
    const r = spawn.sync(process.execPath, ["-v"], { encoding: "utf8" });
    assert.ok(!r.error, String(r.error));
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), process.version);
    const missing = spawn.sync("no-such-command-aiw-1216", [], { encoding: "utf8" });
    assert.equal((missing.error as NodeJS.ErrnoException | undefined)?.code, "ENOENT");
  });

  guard.reached();
  console.log(`\nadvisory-floors: ${passed} passed`);
}

// This script cannot exit 0 without reaching its summary (scripts/lib/summary-guard.ts).
const guard = summaryGuard("advisory-floor-tests");
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
