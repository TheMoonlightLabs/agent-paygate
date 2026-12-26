/**
 * Zero-dependency bundler that compiles src/*.js + worker.js into a single
 * ES-module Cloudflare Worker file at dist/worker.js.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const files = [
  "src/x402.js",
  "src/stripe.js",
  "src/vouchers.js",
  "src/gateway.js",
  "worker.js",
];

function stripLocalImports(source) {
  return source.replace(
    /^import\s+(?:[\s\S]*?)\s+from\s+["']\.\/[^"']+["'];?\s*$/gm,
    ""
  );
}

const chunks = [
  "// Auto-generated single-file Cloudflare Worker bundle for paygate-x402\n",
];

for (const rel of files) {
  const full = path.join(root, rel);
  const raw = fs.readFileSync(full, "utf8");
  chunks.push(`\n// === ${rel} ===\n`);
  chunks.push(stripLocalImports(raw).trim() + "\n");
}

const distDir = path.join(root, "dist");
fs.mkdirSync(distDir, { recursive: true });
const outPath = path.join(distDir, "worker.js");
fs.writeFileSync(outPath, chunks.join(""), "utf8");
console.log(`Bundled ${files.length} files -> ${outPath} (${fs.statSync(outPath).size} bytes)`);
