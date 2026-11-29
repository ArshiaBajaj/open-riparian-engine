// Node test runner for CI: validates every rule pack and runs the same 8 tests as test.html.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const C = require(join(root, "riparian-core.js"));
const defineTests = require(join(root, "tests/core-tests.js"));

const manifest = JSON.parse(readFileSync(join(root, "rules/index.json"), "utf8"));
const packs = {};
let failed = 0;
for (const e of manifest.packs) {
  const p = JSON.parse(readFileSync(join(root, "rules", e.file), "utf8"));
  packs[e.id] = p;
  const v = C.validatePack(p);
  if (!v.ok) { failed++; console.error(`✗ ${e.file}\n   ${v.errors.join("\n   ")}`); }
  else console.log(`✓ ${e.file}${v.warnings.length ? `  (${v.warnings.length} warnings)` : ""}`);
  v.warnings.forEach(w => console.log("   ⚠ " + w));
}
for (const t of defineTests(C, { manifest, packs })) {
  let r; try { r = t.run(); } catch (e) { r = { pass: false, detail: e.stack }; }
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${t.name}\n      ${r.detail}`);
  if (!r.pass) failed++;
}
if (failed) { console.error(`\n${failed} failure(s)`); process.exit(1); }
console.log("\nAll checks passed.");
