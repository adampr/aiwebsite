// What next.config.ts relies on in Next's own code, for the changelog items of next 16.4.7..16.5.2 that touch a
// setting of this site (added with next 16.4.6 -> 16.5.2, 2026-12-16). Each case drives Next's OWN compiled code with
// THIS repository's next.config.ts, or reads the site's own source. Cases titled "16.5" fail on next 16.4.6.
// Run: npm run test:nextconfig (tsx, no network, no DB, no key, no server).
//
//   1. htmlLimitedBots /./: blocking metadata for every identified user agent, except one over 1,024 characters
//      (16.5.0 #100604).
//   2. experimental.proxyClientMaxBodySize "112mb": Next still normalises it and still hands it to the body clone that
//      src/proxy.ts forces on every request, so an upload between 10 MB and 112 MB reaches its route whole.
//   3. The image optimizer: this site renders no next/image, and its only `images` setting is maximumRedirects: 0
//      (2026-12-16, review finding S3). /_next/image accepts every local path without a query string. Since 16.5.0
//      (#98271) it would follow a redirect from such a path to any host; with 0 it answers 508 at the first redirect.
//      Every redirect a visitor can steer also goes through the module's validateRedirect, and the inventory below
//      makes a NEW redirect in src/ fail here until someone has checked it.
//   4. The new @next/safe-image-optimization package (16.5.0) stays unloaded: this site sets no imgOptSafeMode.
//   5. distDir (GHSA-rq6j-fh97-5944): the output stays in .next.
import assert from "node:assert";
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { summaryGuard } from "./lib/summary-guard";
import nextConfig from "../next.config";

// The repository this script belongs to (a mutation run copies the script and a changed file elsewhere).
const ROOT = path.resolve(import.meta.dirname, "..");
// Next itself always comes from the working directory's install.
const req = createRequire(path.join(process.cwd(), "package.json"));
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
async function ok(name: string, fn: () => void | Promise<void>) {
  guard.step(name);
  await fn();
  passed++;
  console.log(`  ok   ${name}`);
}

type LoadedConfig = {
  experimental: { proxyClientMaxBodySize?: number; imgOptSafeMode?: unknown };
  images: Record<string, unknown>;
  distDir: string;
};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(full);
  }
  return out;
}

async function main() {
  const nextV = (req("next/package.json") as { version: string }).version;
  console.log(`next ${nextV}`);

  await ok("pin: next and eslint-config-next are installed at 16.5.2 and pinned exactly", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.dependencies.next, "16.5.2");
    assert.equal(pkg.devDependencies["eslint-config-next"], "16.5.2");
    assert.equal(nextV, "16.5.2");
    // eslint-config-next exports no ./package.json, so read the installed file itself.
    const ecn = JSON.parse(readFileSync(path.join(process.cwd(), "node_modules/eslint-config-next/package.json"), "utf8"));
    assert.equal(ecn.version, "16.5.2");
  });

  // ---- 1. htmlLimitedBots ----------------------------------------------------------------------------------------
  // Next loads the RegExp as its .source (next/dist/server/config.js) and asks shouldServeStreamingMetadata(ua,
  // pattern) on every page request. Since 16.5.0 a user agent longer than 1,024 characters is never matched, so it
  // gets STREAMED metadata like the empty user agent. No real crawler sends one; such a request can put a streamed
  // copy of an ISR page in the cache until its next revalidation, the gap next.config.ts already accepts for an empty
  // user agent.
  const { shouldServeStreamingMetadata } = req("next/dist/server/lib/streaming-metadata.js") as {
    shouldServeStreamingMetadata: (ua: string, pattern: string) => boolean;
  };
  const pattern = (nextConfig.htmlLimitedBots as RegExp | undefined)?.source ?? "";
  const googlebot = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

  await ok("htmlLimitedBots is the RegExp /./", () => {
    assert.ok(nextConfig.htmlLimitedBots instanceof RegExp, "htmlLimitedBots is not a RegExp");
    assert.equal(pattern, ".");
  });

  await ok("Googlebot, a browser, curl and a 1,024-character user agent get blocking metadata", () => {
    for (const ua of [googlebot, chrome, "curl/8.5.0", googlebot.padEnd(1_024, " x")]) {
      assert.equal(shouldServeStreamingMetadata(ua, pattern), false, `streams for ${ua.slice(0, 40)}... (${ua.length} chars)`);
    }
  });

  await ok("16.5: a user agent over 1,024 characters gets streamed metadata, like the empty one", () => {
    assert.equal(shouldServeStreamingMetadata(googlebot.padEnd(1_025, " x"), pattern), true, "a 1,025-character UA is still matched");
    assert.equal(shouldServeStreamingMetadata("", pattern), true, "the empty UA no longer streams");
  });

  // ---- 2. proxyClientMaxBodySize ---------------------------------------------------------------------------------
  const loadConfig = (req("next/dist/server/config.js") as { default: (phase: string, dir: string, o?: object) => Promise<LoadedConfig> }).default;
  const loaded = await loadConfig("phase-production-server", ROOT, { silent: true });
  const MiB = 1024 * 1024;

  await ok("Next's own config loader reads proxyClientMaxBodySize \"112mb\" as 112 MiB", () => {
    assert.equal(loaded.experimental.proxyClientMaxBodySize, 112 * MiB);
  });

  await ok("Next still hands that limit to the request-body clone in next-server.js", () => {
    const src = readFileSync(req.resolve("next/dist/server/next-server.js"), "utf8");
    const at = src.indexOf("proxyClientMaxBodySize");
    assert.ok(at > 0, "next-server.js no longer reads experimental.proxyClientMaxBodySize");
    const near = src.slice(at, at + 400);
    assert.match(near, /getCloneableBody\)?\(\s*req\.originalRequest,\s*bodySizeLimit\)/, "the limit no longer reaches getCloneableBody");
  });

  await ok("an 11 MiB upload passes Next's body clone whole under 112 MiB; the default 10 MiB cuts it (control)", async () => {
    const { getCloneableBody } = req("next/dist/server/body-streams.js") as {
      getCloneableBody: (r: Readable, limit?: number) => { cloneBodyStream(): Readable };
    };
    const through = async (limit: number | undefined): Promise<number> => {
      const chunk = Buffer.alloc(64 * 1024, 7);
      let left = 11 * MiB;
      const body = new Readable({
        read() {
          if (left <= 0) return void this.push(null);
          left -= chunk.length;
          this.push(chunk);
        },
      });
      const clone = getCloneableBody(body, limit).cloneBodyStream();
      let n = 0;
      for await (const c of clone) n += (c as Buffer).length;
      return n;
    };
    assert.equal(await through(loaded.experimental.proxyClientMaxBodySize), 11 * MiB, "the upload was cut under the site's limit");
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal(await through(undefined), 10 * MiB, "the default limit no longer cuts at 10 MiB, so the case above proves nothing");
    } finally {
      console.warn = warn;
    }
  });

  // ---- 3. The image optimizer ------------------------------------------------------------------------------------
  await ok("this site's only images setting is maximumRedirects: 0, and it renders no next/image (src/ and the module)", () => {
    assert.deepEqual((nextConfig as { images?: unknown }).images, { maximumRedirects: 0 });
    const files = [...walk(path.join(ROOT, "src")), ...walk(path.join(ROOT, "packages/aicompany/src"))];
    assert.ok(files.length > 200, `only ${files.length} source files read`);
    const users = files.filter((f) => /from\s+["']next\/image["']|getImageProps|_next\/image\?/.test(readFileSync(f, "utf8")));
    assert.deepEqual(users.map((f) => path.relative(ROOT, f)), [], "a next/image consumer exists: give images a localPatterns entry");
  });

  await ok("Next's optimizer settings: every local path WITHOUT a query is a source, no remote host, no redirect followed", () => {
    // With no images.localPatterns, Next's loader allows every local path but no query string ("All paths are not
    // allowed for a search query by default", next/dist/server/config.js). So /_next/image cannot reach a local
    // route's query parameters, which is where a visitor would steer a redirect. Next's default for
    // maximumRedirects is 3 (next/dist/shared/lib/image-config.js); next.config.ts sets 0.
    const im = loaded.images;
    assert.deepEqual(im.localPatterns, [{ pathname: "**", search: "" }]);
    assert.deepEqual(im.remotePatterns, []);
    assert.deepEqual(im.domains, []);
    assert.equal(im.maximumRedirects, 0);
    assert.equal(im.dangerouslyAllowSVG, false);
  });

  await ok("images.maximumRedirects 0: Next's own internal image fetch answers 508 at the first redirect and follows none", async () => {
    // next/dist/server/image-optimizer.js fetchInternalImage checks `count === 0` (count starts at
    // images.maximumRedirects) BEFORE validateUrlParam and before fetchExternalImage. So neither a local hop nor an
    // off-site one is taken. The local arm runs first: while it fails, the off-site arm never runs, so this case
    // never opens a network connection.
    type MockRes = { statusCode: number; setHeader(k: string, v: string): unknown; write(b: Buffer): unknown; end(): unknown };
    type Handler = (mreq: { url?: string }, mres: MockRes) => Promise<void>;
    const io = req("next/dist/server/image-optimizer.js") as {
      fetchInternalImage: (href: string, r: unknown, s: unknown, h: Handler, images: Record<string, unknown>) => Promise<{ buffer: Buffer }>;
    };
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const run = async (images: Record<string, unknown>, location: string) => {
      const hops: string[] = [];
      const handle: Handler = async (mreq, mres) => {
        hops.push(String(mreq.url));
        if (mreq.url === "/source") {
          mres.statusCode = 307;
          mres.setHeader("Location", location);
        } else {
          mres.statusCode = 200;
          mres.setHeader("Content-Type", "image/png");
          mres.write(png);
        }
        mres.end();
      };
      try {
        const got = await io.fetchInternalImage("/source", { method: "GET", socket: null }, {}, handle, images);
        return { hops, status: 200, bytes: got.buffer.length };
      } catch (e) {
        return { hops, status: (e as { statusCode?: number }).statusCode ?? -1, bytes: 0 };
      }
    };
    assert.deepEqual(await run(loaded.images, "/landing"), { hops: ["/source"], status: 508, bytes: 0 }, "a local redirect was followed");
    assert.deepEqual(await run(loaded.images, "https://evil.example/x"), { hops: ["/source"], status: 508, bytes: 0 }, "an off-site redirect was not refused at the first hop");
    // Control: with Next's default of 3 the same local redirect IS followed, so the 508 above comes from the setting.
    assert.deepEqual(await run({ ...loaded.images, maximumRedirects: 3 }, "/landing"), { hops: ["/source", "/landing"], status: 200, bytes: png.length });
  });

  await ok("every redirect a visitor steers goes through validateRedirect, which refuses every off-site form", async () => {
    // The optimizer's own request carries no cookie, so only an anonymous redirect can feed it. Each one in src/ and
    // in the module either names a fixed path, a fixed identity-provider address, or passes validateRedirect.
    const { validateRedirect } = await import("@aicompany/core/auth/helpers");
    // validateRedirect reads only site.baseUrl.
    const cfg = { site: { baseUrl: "https://ai.xl.net" } } as unknown as Parameters<typeof validateRedirect>[0];
    for (const bad of [
      "https://evil.example/x", "//evil.example/x", "/\\evil.example/x", "/..//evil.example",
      "/%2e%2e//evil.example", "/x/../..//evil.example/path", "javascript:alert(1)", "evil.example",
    ]) {
      const out = validateRedirect(cfg, bad);
      assert.equal(new URL(out, cfg.site.baseUrl).origin, "https://ai.xl.net", `${bad} -> ${out} leaves the site`);
    }
    assert.equal(validateRedirect(cfg, "/roadmap?x=1"), "/roadmap?x=1", "a plain path is kept (control)");
  });

  await ok("the redirect inventory of src/ is unchanged (a new redirect must be checked against the optimizer)", () => {
    // Since next 16.5.0 /_next/image follows a redirect answered by a local source to ANY host, and re-checks no
    // pattern on the hop. images.maximumRedirects: 0 stops that today (case above); this inventory is the second
    // wall, for the day someone raises the setting. If this case fails, read the new redirect: it may name a fixed
    // path on this site, a fixed identity-provider address, or a target that passed validateRedirect. Anything a
    // request can point elsewhere needs images.localPatterns first. Then update the count here.
    const expected: Record<string, number> = {
      "src/app/admin/governance/page.tsx": 1,
      "src/app/admin/layout.tsx": 1,
      "src/app/admin/roadmap/page.tsx": 1,
      "src/app/admin/work/page.tsx": 1,
      "src/app/api/auth/reverify/route.ts": 3,
      "src/app/auth/email/verify/route.ts": 1,
      "src/app/governance/[id]/page.tsx": 1,
      "src/app/roadmap/(steps)/request/page.tsx": 1,
      "src/app/roadmap/(steps)/requested/page.tsx": 1,
      "src/app/roadmap/(steps)/work/page.tsx": 1,
      "src/app/roadmap/approve-admin/page.tsx": 1,
      "src/app/roadmap/page.tsx": 1,
      "src/app/work/requested/page.tsx": 1,
      "src/app/work/submit/page.tsx": 1,
      "src/lib/auth/oauth-hardened.ts": 7,
      "src/lib/rfp/access.ts": 1,
      "src/lib/roadmap/access.ts": 1,
    };
    const call = /\b(?:Response|NextResponse)\.redirect\(|(?<![\w.])(?:redirect|permanentRedirect)\(|\bstatus:\s*30[12378]\b/;
    const found: Record<string, number> = {};
    for (const f of walk(path.join(ROOT, "src"))) {
      const n = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l) && call.test(l)).length;
      if (n) found[path.relative(ROOT, f).split(path.sep).join("/")] = n;
    }
    assert.deepEqual(found, expected);
  });

  // ---- 4. The safe-image package ---------------------------------------------------------------------------------
  await ok("16.5: the optimizer options Next derives for this site leave safe mode off (the new package is never loaded)", () => {
    // next.config.ts sets no imgOptSafeMode; 16.5.2's loader then fills in { nextImage: false } (config.js normalises it).
    assert.equal((nextConfig.experimental as Record<string, unknown> | undefined)?.imgOptSafeMode, undefined);
    const safe = loaded.experimental.imgOptSafeMode as { nextImage?: boolean } | boolean | undefined;
    assert.ok(!(typeof safe === "object" ? safe.nextImage : safe), `imgOptSafeMode is ${JSON.stringify(safe)}`);
    const io = req("next/dist/server/image-optimizer.js") as Record<string, unknown>;
    const derive = io.getImageOptimizerTransformOptions as ((c: unknown, ...rest: unknown[]) => Record<string, unknown>) | undefined;
    assert.equal(typeof derive, "function", "next has no getImageOptimizerTransformOptions (it arrived in 16.5.0)");
    const opts = derive!(loaded);
    assert.ok(!opts.safeImageOptimization, `safeImageOptimization is ${JSON.stringify(opts.safeImageOptimization)}`);
    assert.equal(opts.dangerouslyAllowSVG, false);
  });

  // ---- 5. distDir ------------------------------------------------------------------------------------------------
  const { verifyDistDir } = req("next/dist/lib/dist-dir.js") as {
    verifyDistDir: (distDir: string, appDir: string, workspaceRoot: string) => void;
  };

  await ok("next.config.ts sets no distDir, and the default .next passes Next's check", () => {
    assert.equal(nextConfig.distDir, undefined);
    assert.equal(loaded.distDir, ".next");
    assert.doesNotThrow(() => verifyDistDir(path.join(ROOT, ".next"), ROOT, ROOT));
  });

  await ok("16.5.2: Next refuses a distDir inside public/ or static/ (GHSA-rq6j-fh97-5944)", () => {
    for (const dir of ["public/.next", "public/build", "static/.next"]) {
      assert.throws(() => verifyDistDir(path.join(ROOT, dir), ROOT, ROOT), /reserved/, dir);
    }
  });

  guard.reached();
  console.log(`\nnext-config-contract: ${passed} passed`);
}

// This script cannot exit 0 without reaching its summary (scripts/lib/summary-guard.ts).
const guard = summaryGuard("next-config-contract-tests");
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
