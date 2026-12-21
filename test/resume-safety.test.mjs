// Regression: no resume after Samantha safety line .
// Shutdown/goodbye paused the element; the pause handler then saved
// lastTrack.playing=false, and maybeResumeLastSong gates on that flag,
// so every exit deterministically disabled the next boot's resume.
// Run: node test/resume-safety.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, '..', 'public', 'app.js'), 'utf8');

assert.match(app, /if \(state\._poweringDown\) return;.*resume gate/,
  'saveLastTrack blocked during power-down');
for (const marker of ['SHUTDOWN SYNC (departure animation)',
                      'goodbye: departure animation before close']) {
  const seg = app.slice(app.indexOf(marker), app.indexOf(marker) + 500);
  assert.ok(seg.indexOf('saveLastTrack(true)') >= 0 &&
            seg.indexOf('saveLastTrack(true)') < seg.indexOf('mediaAudio().pause()'),
    marker + ': saves playing state before pausing');
  assert.match(seg, /state\._poweringDown = true;/,
    marker + ': sets _poweringDown');
}
assert.match(app, /log\('RESTART SYNC'\);\s*\n\s*state\._poweringDown = false;/,
  'restart clears _poweringDown');
assert.match(app, /persist\.lastTrack && persist\.lastTrack\.playing && state\.currentTrack >= 0/,
  'restart preserves persisted playing across shutdown->power-on');
assert.match(app, /if \(_exitFlushed\) return; _exitFlushed = true;/,
  'flushOnExit idempotent');
assert.match(app, /hostEvent\('source', 'usb'\);/,
  'BT/LineIn restored source switches to USB for resume');
assert.match(app, /a\.volume >= state\.volume \* 0\.9/,
  'resumePlaying requires audible volume');
console.log('all 10 resume-safety tests passed');
