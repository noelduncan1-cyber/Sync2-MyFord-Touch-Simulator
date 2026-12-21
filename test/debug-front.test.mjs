import assert from 'node:assert';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = join(dirname(fileURLToPath(import.meta.url)), '..') + '/';
const shim = fs.readFileSync(base + 'src/bootstrap/DebugShim.as', 'utf8');
const drop = fs.readFileSync(base + 'src/bootstrap/DebugDrop.as', 'utf8');
const app = fs.readFileSync(base + 'public/app.js', 'utf8');

// the user: native clips load above fixed 19000-20001
// debug overlay depths -- corners/Home navigated native SYNC,
// dropdowns hid behind rows, debug settings taps were eaten.
assert.match(shim, /static function front\(\)/,
  'DebugShim.front exists');
assert.match(shim, /"dbgList","dbgHits","dbgMultiHits","dbgNavHits",\s*\n\s*"dbgInputHits","dbgDrop","dbgBlock","dbgEntGuard"/,
  'all debug overlays fronted in hit order, blockers above dropdown');
assert.match(shim, /swapDepths\(a\.getNextHighestDepth\(\)\)/,
  'overlays swap above highest native depth');
assert.match(shim, /if \(ok\) return;/,
  'front is no-op when already above native (no depth churn)');
assert.match(shim, /DebugShim\.showPage\("main"\);\s*\n\s*DebugShim\.front\(\);/,
  'apply fronts overlays');
assert.match(shim, /DebugShim\.multiHits\[mh\]\._visible = false;\s*\n\s*DebugShim\.front\(\);/,
  'showPage fronts overlays');
assert.match(shim, /static function tick\(\) \{\s*\n\s*if \(!DebugShim\.enabled\) return;\s*\n\s*DebugShim\.front\(\);/,
  'tick re-fronts against later native loads');
assert.match(drop, /c\._visible = true;\s*\n\s*DebugShim\.front\(\);/,
  'dropdown fronts on open');
// Mercury re-added carefully on debug-restored base: options exist,
// front() above unchanged.
assert.match(drop, /\["Mercury","Mercury"\]/, 'Mercury brand dropdown option');
assert.match(drop, /\["Mercury","mercury"\]/, 'Mercury splash dropdown option');
assert.match(shim, /mercury:"Mercury"/, 'Mercury splash name');
console.log('debug-front tests passed');
