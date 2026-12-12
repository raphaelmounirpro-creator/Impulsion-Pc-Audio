import { zipSync, unzipSync } from "fflate";
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
const sources = {};
function add(path) {
  const name = path.replaceAll("\\", "/");
  if (/\.(exe|pdb|sqlite|db|env|key|log)$/i.test(name)) return;
  sources[name] = readFileSync(path);
}
function visit(path) {
  for (const e of readdirSync(path, { withFileTypes: true })) {
    if (e.name === "graphify-out" || e.isSymbolicLink()) continue;
    const p = join(path, e.name);
    if (e.isDirectory()) visit(p);
    else if (e.isFile()) add(p);
  }
}
for (const p of [
  ".agents/skills",
  "src",
  "scripts",
  "tests",
  "public",
  "docs",
  ...["src", "binaries", "capabilities", "icons", "migrations", "notices"].map(
    (v) => "src-tauri/" + v,
  ),
])
  visit(p);
for (const name of [
  ".gitattributes",
  ".gitignore",
  "README.md",
  "DESIGN.md",
  "PRODUCT.md",
  "IMPULSION_MUSIC_PC.md",
  "THIRD_PARTY_LICENSES.md",
  "LICENSE",
  "index.html",
  "package.json",
  "package-lock.json",
  "playwright.config.ts",
  "tsconfig.json",
  "vite.config.ts",
  "src-tauri/Cargo.toml",
  "src-tauri/Cargo.lock",
  "src-tauri/tauri.conf.json",
  "src-tauri/build.rs",
])
  add(name);
mkdirSync("release", { recursive: true });
const output = "release/Impulsion-Music-0.1.0-sources.zip";
writeFileSync(output, zipSync(sources));
const check = unzipSync(readFileSync(output));
for (const [path, data] of Object.entries(sources))
  assert(data.equals(check[path]), path);
console.log(Object.keys(check).length + " fichiers source vérifiés.");
