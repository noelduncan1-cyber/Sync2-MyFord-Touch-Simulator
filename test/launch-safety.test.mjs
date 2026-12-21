// Regression: "app not launching"  on the
// indexing 3s-auto-hide build; rollback opened. Windows were
// show:false with ready-to-show as the ONLY path to visible, so
// any renderer hang before first paint looked like a dead app,
// and nothing was logged to disk to diagnose it.
// Run: node test/launch-safety.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
const main = readFileSync(join(here, '..', 'electron', 'main.js'), 'utf8');
const asDir = join(here, '..', 'src', 'bootstrap');
const mediaUtil = readFileSync(join(asDir, 'MediaUtil.as'), 'utf8');
const bootstrap = readFileSync(join(asDir, 'Bootstrap.as'), 'utf8');

// ready-to-show is no longer the only path to visible.
assert.match(main, /win\.once\('ready-to-show'/, 'ready-to-show primary');
assert.match(main, /setTimeout\(\(\) => show\('fallback-5s'\), 5000\)/,
  'fallback timer shows window even if renderer hangs pre-paint');
assert.match(main, /did-fail-load/, 'load failure shows window');
assert.match(main, /render-process-gone/, 'renderer death logged');
assert.match(main, /launch\.log/, 'launch steps logged to userData');
// All three windows use the safety path, named for the log.
for (const n of ['sync', 'debug', 'cluster'])
  assert.match(main, new RegExp(`showWhenReady\\(\\w+Win, '${n}'\\)`),
    n + ' window uses showWhenReady with name');
// A hidden zombie instance must surface, not swallow the launch.
assert.match(main, /requestSingleInstanceLock\(\)/, 'single-instance lock');
assert.match(main, /'second-instance'/, 'second launch surfaces windows');
assert.match(main, /if \(!gotInstanceLock \|\| goodbyeState === 'done'\) return;/,
  'second instance quit is not trapped by goodbye');
// AS hardening: native-dialog access and watchdog ticks cannot throw.
assert.match(mediaUtil, /function holdNativeIndexDialog\(\) \{\s*\/\/ Fully guarded[\s\S]{0,200}try \{/,
  'holdNativeIndexDialog fully guarded');
assert.doesNotMatch(mediaUtil, /dialogIntervalID = dlg\.dialogIntervalID2 =/,
  'no chained interval assignment');
assert.match(mediaUtil, /watchdog tick error/,
  'watchdog tick errors caught, not thrown into Ruffle');
assert.match(bootstrap, /Bootstrap\.S\.media && Bootstrap\.S\.media\._indexingActive/,
  'setBrowse indexing guard null-safe');
console.log('launch-safety: all pass');
