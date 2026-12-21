// Run every test suite; exit non-zero if any fail.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(dir)
  .filter(f => f.endsWith('.test.mjs') || f === 'cd-detect.mjs').sort();
let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(dir, f)], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.error('FAIL', f); }
}
console.log(failed ? `\n${failed}/${files.length} suites FAILED`
                   : `\nAll ${files.length} suites passed`);
process.exit(failed ? 1 : 0);
