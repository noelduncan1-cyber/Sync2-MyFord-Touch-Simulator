// Regression: typing a command to Samantha in the native AS2 debug
// scene required tapping "Say it" -- Enter did nothing . Enter must send, but only while the Type-a-command
// field has focus (rows/fields are reused across debug pages, so a
// stale focus flag must never fire a command from another page).
// Run: node test/debug-enter.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, '..', 'public', 'app.js'), 'utf8');
const debugShim = readFileSync(join(here, '..', 'src', 'bootstrap', 'DebugShim.as'), 'utf8');

// Key listener registered once in enable().
assert.match(debugShim, /Key\.addListener\(DebugShim\.keyListener\)/,
  'Enter key listener registered');
assert.match(debugShim, /if \(!DebugShim\.keyListener\)/,
  'key listener registered only once');

// Enter handler: code 13, focus-gated, syncs value, then sayCmd
// (the exact action the Say it row sends).
assert.match(debugShim,
  /static function enterKey\(\) \{\s*if \(Key\.getCode\(\) != 13 \|\| !DebugShim\.voiceFocused\) return;/,
  'Enter gated on key code 13 + voice field focus');
const enterBody = debugShim.slice(debugShim.indexOf('static function enterKey'));
assert.match(enterBody, /DebugShim\.sendSet\("voiceCmd"\)/,
  'Enter syncs typed value before sending');
assert.match(enterBody, /Bootstrap\.host\("debugCmd", "sayCmd"\)/,
  'Enter sends sayCmd like the Say it row');

// Focus tracking only on the current voiceCmd field; reused rows
// get handlers cleared, and leaving the voice page disarms Enter.
assert.match(debugShim,
  /item\[2\] == "voiceCmd"\) \{\s*row\.dbgVal\.onSetFocus = function\(\) \{ DebugShim\.voiceFocused = true; \};/,
  'voiceCmd field arms Enter on focus');
assert.match(debugShim, /row\.dbgVal\.onKillFocus = function\(\) \{ DebugShim\.voiceFocused = false; \};/,
  'voiceCmd field disarms Enter on blur');
assert.match(debugShim, /row\.dbgVal\.onSetFocus = null;/,
  'reused row fields clear focus handlers');
assert.match(debugShim, /if \(pg != "voice"\) DebugShim\.voiceFocused = false;/,
  'leaving voice page disarms Enter');

// JS side unchanged: sayCmd clicks Say it; HTML panel Enter too.
assert.match(app, /else if \(a === 'sayCmd'\) click\('voiceCmdBtn'\);/,
  'sayCmd still routes to Say it button');
assert.match(app,
  /\$\('voiceCmd'\)\.addEventListener\('keydown', e => \{ if \(e\.key === 'Enter'\) runVoiceCommand\(e\.target\.value\); \}\);/,
  'HTML panel Enter still sends');

console.log('debug-enter: all pass');
