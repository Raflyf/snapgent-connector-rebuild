import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname);
const SRC = path.join(ROOT, "src");
const DIST = path.join(ROOT, "dist");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

function collectTsFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "types") continue;
      out.push(...collectTsFiles(full, base));
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      out.push(path.relative(base, full));
    }
  }
  return out;
}

const tsEntries = collectTsFiles(SRC);
const entryPoints = Object.fromEntries(
  tsEntries.map((rel) => [
    rel.replace(/\.ts$/, "").replaceAll("\\", "/"),
    path.join(SRC, rel),
  ])
);

const t0 = performance.now();

// Compile each MV3 script in place as a CLASSIC browser script (NOT ESM) and
// keep identifier names intact so top-level globals (ZS, ZS_ANTISLOP, ZSParse,
// ZSGuard, ZSProvider) remain shared across content_scripts and importScripts().
await build({
  entryPoints,
  outdir: DIST,
  bundle: false,
  target: ["chrome120", "firefox128"],
  minifyWhitespace: true,
  minifySyntax: true,
  minifyIdentifiers: false,
  charset: "utf8",
  logLevel: "info",
});

// Minify CSS stylesheets into dist/
for (const cssFile of ["overlay.css", "overlay-theme.css"]) {
  await build({
    entryPoints: [path.join(SRC, "styles", cssFile)],
    outfile: path.join(DIST, cssFile),
    bundle: false,
    minify: true,
    logLevel: "silent",
  });
}

// Copy static assets (manifest.json, popup.html, icon.png)
fs.copyFileSync(path.join(ROOT, "manifest.json"), path.join(DIST, "manifest.json"));
fs.copyFileSync(path.join(SRC, "popup.html"), path.join(DIST, "popup.html"));
const iconSrc = path.join(SRC, "icon.png");
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(DIST, "icon.png"));
}

const ms = Math.round(performance.now() - t0);
console.log(`Built ${tsEntries.length} TypeScript scripts + 2 CSS files into dist/ in ${ms}ms`);
