import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  trailingSlash: false,
  // Every non-empty UA gets BLOCKING metadata (@aicompany/core v1.98.0 host
  // step, applied 2026-08-19 ahead of the pin bump). Next >=15.2 streaming
  // metadata otherwise races generateMetadata against the shell flush on
  // dynamic/ISR renders and can ship <title>/canonical/og into <body>; the
  // UA-shared ISR cache then serves that copy to every reader until the next
  // revalidation, and head-only SEO parsers score the page titleless.
  htmlLimitedBots: /./,
  // @aicompany/core ships TypeScript source (consumed as a git submodule via
  // file: dependency) — Next must transpile it.
  transpilePackages: ["@aicompany/core"],
  // pdf.js resolves its worker via a dynamic import relative to pdf.mjs
  // ("./pdf.worker.mjs"); bundling it into .next/server/chunks breaks that
  // resolution and every PDF extraction throws. Run it from node_modules.
  // pdfkit (>=0.20) loads its standard fonts through its package-internal
  // `#standard-fonts/*` import map (before 0.20 it read .afm files via fs);
  // bundling breaks that resolution (upstream foliojs/pdfkit#1801) and the
  // first doc.font() call throws. Run both from node_modules.
  serverExternalPackages: ["pdfjs-dist", "pdfkit"],
  // The site renders no next/image, so /_next/image serves no picture here.
  // Since next 16.5.0 the optimizer follows a redirect from a local source
  // to ANY host (next/dist/server/image-optimizer.js fetchInternalImage).
  // 0 makes it answer 508 at the first redirect instead (package round
  // 2026-12-16, review finding S3). Pinned by test:nextconfig.
  images: {
    maximumRedirects: 0,
  },
  // src/proxy.ts runs on every route, and Next 16.3 then buffers each
  // request body through a clone capped at 10 MB by default
  // (experimental.proxyClientMaxBodySize, next/dist/server/next-server.js
  // getCloneableBody): a larger body reaches the route TRUNCATED, never
  // refused, so the /rfp supporting-documents upload (POST /api/rfp/library,
  // 32 MB per file, src/lib/rfp/attachments.ts LIBRARY_MAX_BYTES, §5.17.23)
  // failed to parse above 10 MB, and a /work package upload above the cap
  // was silently cut. Because this knob TRUNCATES, it must sit ABOVE the
  // outer gate, never below it: nginx's server-level client_max_body_size
  // is 110m (verified on the VM, /etc/nginx/aiwebsite.d), so 112 MB
  // guarantees nothing nginx forwards is ever cut, and nginx stays the
  // effective request-size limit (owner ask 2026-10-18). Every route's own
  // size checks still refuse honestly below that.
  experimental: {
    proxyClientMaxBodySize: "112mb",
  },
  // @aicompany/core's admin blog API (packages/aicompany/src/admin/api/blog.ts,
  // submodule — not editable here) spawns node_modules/.bin/tsx via
  // path.join(process.cwd(), ...), which makes Turbopack's file tracing walk
  // the whole project and warn "Encountered unexpected file in NFT list"
  // (flagged file: next.config.ts). Verified 2026-07-25: the warning is
  // emitted during trace collection, so outputFileTracingExcludes cannot
  // silence it (it only filters the .nft.json output afterwards). NFT output
  // is unused by this deploy model anyway (no `output: "standalone"`; the VM
  // builds in place with full node_modules and runs `next start`), so this
  // build-time-only diagnostic is suppressed with a tightly scoped
  // ignoreIssue. REMOVE once upstream fixes blog.ts (the real fix is a
  // /*turbopackIgnore: true*/ comment on its path.join(process.cwd(), ...)
  // calls) — this ignore would also mask a future whole-project trace
  // introduced by host code, so it must not outlive the upstream bug.
  turbopack: {
    ignoreIssue: [
      {
        path: /next\.config\.ts$/,
        title: "Encountered unexpected file in NFT list",
      },
    ],
  },
  // NOTE: experimental.inlineCss was REMOVED 2026-07-29 (growth-portfolio panel
  // follow-up). It inlined the whole Tailwind bundle into the document — and,
  // via a Next 16.2.11 defect in getGlobalErrorStyles, THREE times per response
  // (once as <style>, twice more inside the RSC flight stream). Because this
  // site's HTML is served no-store, that CSS was re-transferred on every single
  // view and could never enter the browser cache; as an external chunk it is
  // immutable/1-year. Measured on itsupportchicago (same stack, same defect):
  // document 465,569 -> 143,278 B, <h1> byte offset 114,165 -> 7,610.
  // Do NOT re-add it without re-reading reviews/ in packages/aicompany and
  // re-running the page-size floors in deploy/synth-inventory.json — those
  // floors were calibrated against the inflated bytes and had to be lowered.
};

export default nextConfig;
