import { createHash } from "node:crypto";
import {
  readFileSync,
  cpSync,
  statSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import assert from "node:assert/strict";
const root = "src-tauri/target/release",
  dest = "release",
  portable = join(dest, "Impulsion Music");
const setup = join(root, "bundle/nsis/Impulsion Music_0.1.0_x64-setup.exe");
assert(
  statSync(setup).mtimeMs + 2000 >=
    statSync(join(root, "impulsion.exe")).mtimeMs,
  "Recompiler NSIS",
);
mkdirSync(portable, { recursive: true });
cpSync(setup, join(dest, "Impulsion-Music-0.1.0-x64-setup.exe"));
for (const f of ["impulsion.exe", "notices", "binaries"])
  cpSync(join(root, f), join(portable, f), { recursive: true });
cpSync("LICENSE", join(portable, "LICENSE"));
const hash = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const lock = JSON.parse(
  readFileSync("src-tauri/binaries/tool-lock.json", "utf8"),
);
for (const [tool, info] of Object.entries(lock))
  assert.equal(hash(join(portable, "binaries", tool + ".exe")), info.sha256);
const files = readdirSync(dest, { recursive: true })
  .map((f) => join(dest, f))
  .filter((f) => !f.endsWith("SHA256SUMS.txt") && statSync(f).isFile())
  .sort();
const sums = files.map((f) => hash(f) + "  " + relative(dest, f));
writeFileSync(join(dest, "SHA256SUMS.txt"), sums.join("\n") + "\n");
console.log(
  sums.filter((s) => s.endsWith("setup.exe") || s.endsWith("impulsion.exe")),
);
